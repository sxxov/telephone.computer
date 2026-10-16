package mobile

import (
	"context"
	"errors"
	"fmt"
	"time"
	"unicode/utf8"

	"go.mau.fi/mautrix-meta/pkg/connector"
	"go.mau.fi/mautrix-meta/pkg/igconnector"
	"go.mau.fi/mautrix-meta/pkg/messagix/httpclient"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	"telephone.computer/connector-runtime/localmatrix"
	devicesync "telephone.computer/connector-runtime/sync"
)

// Messenger and Instagram sends (M15). A WhatsApp send converts the message
// itself and calls the source's client. A Meta send hands the message to the
// connector's own HandleMatrixMessage, so mautrix-meta's conversion, upload and
// send (and its handling of an encrypted Messenger chat) are the ones that run.
// What stays the runtime's, as for WhatsApp:
//   - the command is claimed durably before any source call, so the same
//     command id never sends twice;
//   - the dispatch marker is written just before the source is called;
//   - the platform policy and the send gate, which dispatchPaced applies;
//   - the room features, checked before anything is saved;
//   - the echo binds to the command by the message id the source answered with.

const metaSendTimeout = nativeSendMetaTextTimeoutMs * time.Millisecond

// metaSendDeadline bounds one send: a text's, or an upload's.
func metaSendDeadline(command localmatrix.SendCommand) time.Duration {
	if command.Attachment == nil {
		return metaSendTimeout
	}
	return nativeSendAttachmentTimeoutMs * time.Millisecond
}

// admitMetaSend checks that the send's handle is current and that the account
// can take it now, and registers it so Close can cancel it. The returned
// function ends the send's registration.
func (runtime *Runtime) admitMetaSend(connectionID, generation string, chat chatRef, command localmatrix.SendCommand) (*bridgev2.UserLogin, context.Context, func(), error) {
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	if runtime.closed || !metaNetwork(runtime.network) || chat.Network != runtime.network ||
		connectionID != runtime.connectionID || generation != runtime.generation {
		return nil, nil, nil, errClosedSend
	}
	login := runtime.bridge.GetCachedUserLoginByID(networkid.UserLoginID(chat.AccountID))
	switch {
	case login == nil || login.Client == nil || !runtime.metaOnline.isSynced(chat.AccountID):
		return nil, nil, nil, errors.Join(errSendUnavailable, errors.New("account is not connected"))
	case login.User == nil || login.User.MXID != localmatrix.OwnerID:
		return nil, nil, nil, refused("foreign send account")
	}
	if _, busy := runtime.metaSendOps[chat.AccountID]; busy {
		return nil, nil, nil, errors.Join(errSendUnavailable, errors.New("source send busy"))
	}
	ctx, cancel := context.WithTimeout(context.Background(), metaSendDeadline(command))
	if runtime.metaSendOps == nil {
		runtime.metaSendOps = make(map[string]context.CancelFunc)
	}
	runtime.metaSendOps[chat.AccountID] = cancel
	runtime.sendActive.Add(1)
	return login, ctx, func() {
		cancel()
		runtime.mu.Lock()
		delete(runtime.metaSendOps, chat.AccountID)
		runtime.mu.Unlock()
		runtime.sendActive.Done()
	}, nil
}

// plainSendPortal loads the portal of a send and refuses one the bridge has
// not made a room for.
func (runtime *Runtime) plainSendPortal(ctx context.Context, key networkid.PortalKey) (*database.Portal, error) {
	portal, err := runtime.bridge.DB.Portal.GetByKey(ctx, key)
	if err != nil {
		return nil, fmt.Errorf("read send portal: %w", err)
	}
	if portal == nil || portal.MXID != runtime.bridge.Matrix.GenerateDeterministicRoomID(key) || portal.Metadata == nil {
		return nil, refused("send portal unavailable")
	}
	return portal, nil
}

// acceptsText is nil when the room features take a text of this length.
func acceptsText(features *event.RoomFeatures, text string) error {
	switch {
	case features == nil:
		return refused("chat reports no features")
	case features.MaxTextLength > 0 && utf8.RuneCountInString(text) > features.MaxTextLength:
		return refused("message exceeds the chat's length")
	}
	return nil
}

// metaSendTarget loads the chat's portal and the message a send replies to,
// and refuses what the chat's room features do not take.
func (runtime *Runtime) metaSendTarget(ctx context.Context, login *bridgev2.UserLogin, chat chatRef, command localmatrix.SendCommand, replyTo *sourceRef) (*database.Portal, *database.Message, error) {
	key := networkid.PortalKey{ID: networkid.PortalID(chat.ConversationID), Receiver: networkid.UserLoginID(chat.AccountID)}
	portal, err := runtime.plainSendPortal(ctx, key)
	if err != nil {
		return nil, nil, err
	}
	features := login.Client.GetCapabilities(ctx, &bridgev2.Portal{Bridge: runtime.bridge, Portal: portal})
	if command.Attachment == nil {
		if err := acceptsText(features, command.Text); err != nil {
			return nil, nil, err
		}
	}
	if replyTo == nil {
		return portal, nil, nil
	}
	if features == nil || !features.Reply.Partial() {
		return nil, nil, refused("chat takes no replies")
	}
	reply, err := runtime.store.ReadReplyTarget(ctx, runtime.bridge.DB, chat.Network, chat.AccountID, chat.ConversationID, replyTo.MessageID, replyTo.PartID, replyTo.RevisionID)
	if err != nil {
		return nil, nil, fmt.Errorf("read reply target: %w", err)
	}
	if reply == nil {
		return nil, nil, refused("reply target changed or unavailable")
	}
	return portal, reply, nil
}

// claimMetaSend claims the command under a fresh offline threading id, the
// transaction id the source dedupes a message on.
func (runtime *Runtime) claimMetaSend(ctx context.Context, portal *database.Portal, command localmatrix.SendCommand) (localmatrix.SendOutboxRecord, bool, error) {
	generator, ok := runtime.bridge.Network.(bridgev2.TransactionIDGeneratingNetwork)
	if !ok {
		return localmatrix.SendOutboxRecord{}, false, errors.New("source names no transaction ids")
	}
	otid := string(generator.GenerateTransactionID(localmatrix.OwnerID, portal.MXID, event.EventMessage))
	return runtime.store.ClaimMetaSend(ctx, command, otid, database.NetworkTxnMXIDPrefix+otid)
}

// endMetaSend records a claimed send that the source never saw, and answers
// with its saved record.
func (runtime *Runtime) endMetaSend(chat chatRef, saved localmatrix.SendOutboxRecord, next localmatrix.SendStatus) (localmatrix.SendView, error) {
	fresh, stop := context.WithTimeout(context.Background(), time.Second)
	defer stop()
	if _, err := runtime.store.SetMetaSendStatus(fresh, saved, next); err != nil {
		return localmatrix.SendView{}, errors.Join(err, errors.New("pre-invocation send requires recovery"))
	}
	return runtime.savedSend(fresh, chat, saved.Command.CommandID)
}

func (runtime *Runtime) sendMeta(connectionID, generation string, chat chatRef, command localmatrix.SendCommand, file *outgoingFile, replyTo *sourceRef) (view localmatrix.SendView, resultErr error) {
	started := time.Now()
	if replyTo != nil {
		command.ReplyToMessageID, command.ReplyToPartID = replyTo.MessageID, replyTo.PartID
	}
	if command.Attachment == nil {
		// An attachment send logs itself (logSend), whatever the network.
		defer func() { logMetaSend(mediaLog(runtime.network), view, resultErr, started) }()
	}
	login, ctx, finish, err := runtime.admitMetaSend(connectionID, generation, chat, command)
	if err != nil {
		return view, err
	}
	defer finish()
	portal, reply, err := runtime.metaSendTarget(ctx, login, chat, command, replyTo)
	if err != nil {
		return view, err
	}
	saved, fresh, err := runtime.claimMetaSend(ctx, portal, command)
	if err != nil {
		return view, err
	}
	if !fresh {
		return runtime.savedSend(ctx, chat, command.CommandID)
	}
	// Every error before the dispatch marker ends this new command, which the source never saw.
	dispatched := false
	defer func() {
		if !dispatched {
			view, resultErr = runtime.endMetaSend(chat, saved, localmatrix.SendRetryableFailure)
		}
	}()
	content, release, err := runtime.outgoingContent(saved.Command, file)
	if err != nil {
		return view, err
	}
	defer release()
	message := &bridgev2.MatrixMessage{
		MatrixEventBase: bridgev2.MatrixEventBase[*event.MessageEventContent]{
			Event: &event.Event{
				ID: id.EventID(saved.EventID), RoomID: portal.MXID, Sender: localmatrix.OwnerID,
				Type: event.EventMessage, Content: event.Content{Parsed: content},
			},
			Content:            content,
			Portal:             &bridgev2.Portal{Bridge: runtime.bridge, Portal: portal},
			InputTransactionID: networkid.RawTransactionID(saved.SourceTransactionID),
		},
		ReplyTo: reply,
	}
	if reply != nil {
		current, e := runtime.store.ReadReplyTarget(ctx, runtime.bridge.DB, chat.Network, chat.AccountID, chat.ConversationID, replyTo.MessageID, replyTo.PartID, replyTo.RevisionID)
		if e != nil || current == nil || current.RowID != reply.RowID {
			return view, errors.New("reply target changed")
		}
	}
	if ctx.Err() != nil {
		return view, errors.New("send handle closed")
	}
	if _, err = runtime.store.BeginSendDispatch(ctx, chat.AccountID, command.CommandID, saved.SourceTransactionID); err != nil {
		return view, err
	}
	dispatched = true
	response, sendErr := login.Client.HandleMatrixMessage(ctx, message)
	return runtime.finishMetaSend(chat, saved, response, sendErr)
}

// metaSendEnd is how a dispatched send ended, from what the connector
// answered: the message's id, or an error, which is a failure only when the
// error says the source never took the message.
func (runtime *Runtime) metaSendEnd(accountID string, response *bridgev2.MatrixMessageResponse, sendErr error) (localmatrix.SendStatus, string) {
	if sendErr == nil && response != nil && response.DB != nil && response.DB.ID != "" {
		runtime.policy.sendSucceeded(accountID)
		return localmatrix.SendSourceConfirmed, string(response.DB.ID)
	}
	if sendErr == nil {
		return localmatrix.SendOutcomeUnknown, ""
	}
	if errors.Is(sendErr, httpclient.ErrRateLimited) {
		runtime.policy.rateLimited(accountID)
	}
	return metaSendFailure(sendErr), ""
}

// metaSendFailure sorts an error of the connector's send. A message the
// source never took is a failure: retryable, or permanent when it cannot be
// sent at all (an unsupported kind, a logged-out account). Anything else,
// such as a timeout while the source was working, may have been delivered.
func metaSendFailure(err error) localmatrix.SendStatus {
	switch {
	case errors.Is(err, bridgev2.ErrUnsupportedMessageType), errors.Is(err, bridgev2.ErrNotLoggedIn):
		return localmatrix.SendPermanentFailure
	case errors.Is(err, bridgev2.ErrMediaDownloadFailed), errors.Is(err, bridgev2.ErrMediaReuploadFailed),
		errors.Is(err, httpclient.ErrRateLimited), errors.Is(err, httpclient.ErrTokenInvalidated),
		errors.Is(err, httpclient.ErrConsentRequired), errors.Is(err, connector.ErrNotConnected),
		errors.Is(err, igconnector.ErrIGIDNotFound):
		return localmatrix.SendRetryableFailure
	}
	return localmatrix.SendOutcomeUnknown
}

// finishMetaSend records the end of a dispatched send and answers with its
// saved record. An answer that cannot be written is recorded as unknown.
func (runtime *Runtime) finishMetaSend(chat chatRef, saved localmatrix.SendOutboxRecord, response *bridgev2.MatrixMessageResponse, sendErr error) (localmatrix.SendView, error) {
	next, messageID := runtime.metaSendEnd(chat.AccountID, response, sendErr)
	fresh, stop := context.WithTimeout(context.Background(), time.Second)
	defer stop()
	var err error
	if next == localmatrix.SendSourceConfirmed {
		if _, err = runtime.store.ConfirmMetaSend(fresh, saved, messageID); err != nil {
			next = localmatrix.SendOutcomeUnknown
		}
	}
	if next != localmatrix.SendSourceConfirmed {
		_, err = runtime.store.SetMetaSendStatus(fresh, saved, next)
	}
	if err != nil {
		return localmatrix.SendView{}, errors.New("send outcome requires recovery")
	}
	return runtime.savedSend(fresh, chat, saved.Command.CommandID)
}

// logMetaSend writes the outcome of one Messenger or Instagram text send: how
// it ended, never its text.
func logMetaSend(log devicesync.Logger, view localmatrix.SendView, err error, started time.Time) {
	status := "error"
	switch {
	case errors.Is(err, errSendUnavailable):
		status = "unavailable"
	case errors.Is(err, errSendRefused):
		status = "refused"
	case err == nil:
		status = string(view.Record.Status)
	}
	log("send.meta", devicesync.Fields{"kind": "text", "status": status, "durationMs": time.Since(started).Milliseconds()})
}
