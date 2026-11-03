package mobile

import (
	"context"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	"telephone.computer/connector-runtime/localmatrix"
)

var (
	// errSendUnavailable marks a send the source cannot take now, because it
	// is not connected or is sending another message. Nothing was saved, so
	// the same command can be sent later.
	errSendUnavailable = errors.New("source unavailable for sending")
	// errSendRefused marks a send this chat or reply target can never take.
	// Nothing was saved.
	errSendRefused = errors.New("send refused")
)

func refused(reason string) error {
	return fmt.Errorf("%w: %s", errSendRefused, reason)
}

// nativeSendMessage sends one text message under the caller's command id.
// The command is claimed durably before any source call, so the same id
// returns its saved outcome instead of sending twice.
func (runtime *Runtime) nativeSendMessage(request sendMessageRequest) (sendMessageResponse, error) {
	chat := chatRef{Network: request.Network, AccountID: request.AccountID, ConversationID: request.ConversationID}
	command := localmatrix.SendCommand{
		Network: chat.Network, AccountID: chat.AccountID, PortalID: chat.ConversationID,
		CommandID: request.CommandID, Text: request.Text,
	}
	view, err := runtime.dispatchPaced(request.ConnectionID, request.Generation, chat, command, nil, replySource(chat, request.ReplyTo))
	return sendOutcome(view, err)
}

// replySource is the message a send replies to, or nil.
func replySource(chat chatRef, reply *sendReply) *sourceRef {
	if reply == nil {
		return nil
	}
	source := &sourceRef{Chat: chat, MessageID: reply.MessageID, PartID: reply.PartID}
	if reply.RevisionID != nil {
		source.RevisionID = *reply.RevisionID
	}
	return source
}

// sendOutcome answers a send: its saved record, or that nothing was saved
// because the source cannot take it now (unavailable) or never (refused).
func sendOutcome(view localmatrix.SendView, err error) (sendMessageResponse, error) {
	switch {
	case errors.Is(err, errSendUnavailable):
		return sendMessageResponse{Outcome: "unavailable"}, nil
	case errors.Is(err, errSendRefused):
		return sendMessageResponse{Outcome: "refused"}, nil
	case err != nil:
		return sendMessageResponse{}, err
	}
	record := nativeSendRecord(view)
	return sendMessageResponse{Outcome: "saved", Record: &record}, nil
}

// savedSend reads a command this runtime has claimed; it must exist.
func (runtime *Runtime) savedSend(ctx context.Context, chat chatRef, commandID string) (localmatrix.SendView, error) {
	view, err := runtime.readSendView(ctx, chat, commandID)
	if err != nil {
		return localmatrix.SendView{}, err
	}
	if view == nil {
		return localmatrix.SendView{}, errors.New("claimed send is missing")
	}
	return *view, nil
}

// whatsAppSendPortal loads the portal of a WhatsApp send and refuses one the
// app never sends to: a chat that is not an ordinary group or direct chat, a
// bot, an announcement group or a community's subgroup.
func (runtime *Runtime) whatsAppSendPortal(ctx context.Context, key networkid.PortalKey) (types.JID, *database.Portal, error) {
	target, err := waid.ParsePortalID(key.ID)
	if err != nil || target.Device != 0 || target.IsBot() || (target.Server != types.GroupServer && target.Server != types.HiddenUserServer) {
		return types.JID{}, nil, refused("unsupported ordinary send portal")
	}
	portal, err := runtime.bridge.DB.Portal.GetByKey(ctx, key)
	if err != nil {
		return types.JID{}, nil, fmt.Errorf("read send portal: %w", err)
	}
	if portal == nil || portal.MXID != runtime.bridge.Matrix.GenerateDeterministicRoomID(key) {
		return types.JID{}, nil, refused("send portal unavailable")
	}
	metadata, ok := portal.Metadata.(*waid.PortalMetadata)
	if !ok || metadata == nil || metadata.CommunityAnnouncementGroup || portal.ParentKey.ID != "" {
		return types.JID{}, nil, refused("nonordinary send portal")
	}
	return target, portal, nil
}

func (runtime *Runtime) sendLocal(connectionID, generation string, chat chatRef, command localmatrix.SendCommand, file *outgoingFile, replyTo *sourceRef) (view localmatrix.SendView, resultErr error) {
	if metaNetwork(runtime.network) {
		return runtime.sendMeta(connectionID, generation, chat, command, file, replyTo)
	}
	if replyTo != nil {
		command.ReplyToMessageID = replyTo.MessageID
		command.ReplyToPartID = replyTo.PartID
	}
	runtime.mu.Lock()
	if runtime.closed || runtime.network != "whatsapp" || runtime.whatsAppSource == nil || chat.Network != runtime.network ||
		connectionID != runtime.connectionID || generation != runtime.generation {
		runtime.mu.Unlock()
		return view, errors.New("stale or foreign send handle")
	}
	capture, err := runtime.sendCapture(connectionID, generation, chat.AccountID)
	if err != nil {
		err = errors.Join(errSendUnavailable, err)
	} else if capture.ownerID != string(localmatrix.OwnerID) || capture.bridgeID != localmatrix.WhatsAppBridgeID {
		err = refused("foreign send account")
	}
	if err != nil {
		runtime.mu.Unlock()
		return view, err
	}
	if runtime.sendOps == nil {
		runtime.sendOps = make(map[*whatsmeow.Client]context.CancelFunc)
	}
	if _, busy := runtime.sendOps[capture.inner]; busy {
		runtime.mu.Unlock()
		return view, errors.Join(errSendUnavailable, errors.New("source send busy"))
	}
	ctx, cancel := context.WithTimeout(context.Background(), sendDeadline(command))
	runtime.sendOps[capture.inner] = cancel
	runtime.sendActive.Add(1)
	runtime.mu.Unlock()
	defer func() {
		cancel()
		runtime.mu.Lock()
		delete(runtime.sendOps, capture.inner)
		runtime.mu.Unlock()
		runtime.sendActive.Done()
	}()
	key := networkid.PortalKey{ID: networkid.PortalID(chat.ConversationID), Receiver: networkid.UserLoginID(chat.AccountID)}
	target, portal, err := runtime.whatsAppSendPortal(ctx, key)
	if err != nil {
		return view, err
	}
	var reply *database.Message
	if replyTo != nil {
		reply, err = runtime.store.ReadReplyTarget(ctx, runtime.bridge.DB, chat.Network, chat.AccountID, chat.ConversationID, replyTo.MessageID, replyTo.PartID, replyTo.RevisionID)
		if err != nil {
			return view, fmt.Errorf("read reply target: %w", err)
		}
		if reply == nil {
			return view, refused("reply target changed or unavailable")
		}
	}
	var epoch string
	err = runtime.db.QueryRowContext(ctx, `SELECT epoch FROM local_account_lineage WHERE network='whatsapp' AND account_id=? AND owner_id=? AND connection_id=? AND bridge_id='`+localmatrix.WhatsAppBridgeID+`'`, chat.AccountID, localmatrix.OwnerID, connectionID).Scan(&epoch)
	if errors.Is(err, sql.ErrNoRows) {
		return view, refused("send lineage unavailable")
	}
	if err != nil {
		return view, fmt.Errorf("read send lineage: %w", err)
	}
	rawID := string(runtime.whatsAppSource.GenerateTransactionID(localmatrix.OwnerID, portal.MXID, event.EventMessage))
	saved, newClaim, err := runtime.store.ClaimLinkedSend(ctx, command, rawID, database.NetworkTxnMXIDPrefix+rawID, epoch)
	if err != nil {
		return view, err
	}
	if !newClaim {
		return runtime.savedSend(ctx, chat, command.CommandID)
	}
	// Every error before the durable marker ends this new, known-not-invoked command.
	marked := false
	defer func() {
		if marked {
			return
		}
		fresh, stop := context.WithTimeout(context.Background(), time.Second)
		_, failureErr := runtime.store.SetLinkedSendStatus(fresh, saved, epoch, localmatrix.SendRetryableFailure, false)
		stop()
		if failureErr != nil {
			// A lost marker-COMMIT response may mean started, without source IO.
			unknownCtx, end := context.WithTimeout(context.Background(), time.Second)
			_, failureErr = runtime.store.SetLinkedSendStatus(unknownCtx, saved, epoch, localmatrix.SendOutcomeUnknown, true)
			end()
		}
		if failureErr != nil {
			view = localmatrix.SendView{}
			resultErr = errors.Join(resultErr, errors.New("pre-invocation send requires recovery"))
			return
		}
		readCtx, end := context.WithTimeout(context.Background(), time.Second)
		defer end()
		view, resultErr = runtime.savedSend(readCtx, chat, command.CommandID)
	}()
	if !strings.HasPrefix(saved.SourceTransactionID, "3EB0") || len(saved.SourceTransactionID) != 22 || strings.ToUpper(saved.SourceTransactionID) != saved.SourceTransactionID || saved.EventID != database.NetworkTxnMXIDPrefix+saved.SourceTransactionID {
		return view, errors.New("invalid saved source transaction")
	}
	if _, err = hex.DecodeString(saved.SourceTransactionID); err != nil {
		return view, errors.New("invalid saved source transaction")
	}
	content, release, err := runtime.outgoingContent(saved.Command, file)
	if err != nil {
		return view, err
	}
	defer release()
	evt := &event.Event{ID: id.EventID(saved.EventID), RoomID: portal.MXID, Sender: localmatrix.OwnerID, Type: event.EventMessage, Content: event.Content{Parsed: content}}
	converted, extra, err := runtime.whatsAppSource.MsgConv.ToWhatsApp(ctx, capture.inner, evt, content, reply, nil, &bridgev2.Portal{Bridge: runtime.bridge, Portal: portal})
	if err != nil {
		// An upload WhatsApp rate-limited is a limit hit, not a bad message.
		if isRateLimited(err) {
			runtime.policy.rateLimited(chat.AccountID)
		}
		return view, errors.New("send conversion failed")
	}
	if converted == nil || extra == nil || extra.Peer || !extra.InlineBotJID.IsEmpty() || extra.Meta != nil {
		return view, errors.New("unsupported converted operation")
	}
	extra.ID = types.MessageID(saved.SourceTransactionID)
	extra.Timeout = 5 * time.Second
	if replyTo != nil {
		if err := runtime.quoteInContext(ctx, capture.inner, converted, chat, reply, *replyTo); err != nil {
			return view, err
		}
	}
	if replyTo != nil {
		current, e := runtime.store.ReadReplyTarget(ctx, runtime.bridge.DB, chat.Network, chat.AccountID, chat.ConversationID, replyTo.MessageID, replyTo.PartID, replyTo.RevisionID)
		if e != nil || current == nil || current.RowID != reply.RowID {
			return view, errors.New("reply target changed")
		}
	}
	runtime.mu.Lock()
	runtime.whatsAppSource.mu.RLock()
	current := !runtime.closed && runtime.whatsAppSource.current(capture) && ctx.Err() == nil
	runtime.whatsAppSource.mu.RUnlock()
	runtime.mu.Unlock()
	if !current {
		return view, errors.New("send capture changed")
	}
	if _, err = runtime.store.BeginSendDispatch(ctx, chat.AccountID, command.CommandID, saved.SourceTransactionID); err != nil {
		return view, err
	}
	marked = true
	response, sourceErr := capture.inner.SendMessage(ctx, target, converted, *extra)
	runtime.whatsAppSource.recordSend(target, converted, response, sourceErr)
	next := localmatrix.SendOutcomeUnknown
	if sourceErr == nil && response.ID == types.MessageID(saved.SourceTransactionID) && response.Chat == target {
		next = localmatrix.SendSourceConfirmed
		runtime.policy.sendSucceeded(chat.AccountID)
	} else if isRateLimited(sourceErr) {
		runtime.policy.rateLimited(chat.AccountID)
	}
	fresh, stop := context.WithTimeout(context.Background(), time.Second)
	defer stop()
	_, persistErr := runtime.store.SetLinkedSendStatus(fresh, saved, epoch, next, true)
	if persistErr != nil && next == localmatrix.SendSourceConfirmed {
		retryCtx, end := context.WithTimeout(context.Background(), time.Second)
		defer end()
		_, persistErr = runtime.store.SetLinkedSendStatus(retryCtx, saved, epoch, localmatrix.SendOutcomeUnknown, true)
	}
	if persistErr != nil {
		return view, errors.New("send outcome requires recovery")
	}
	if next == localmatrix.SendSourceConfirmed {
		runtime.whatsAppSource.echoOwnSend(capture, target, response, converted)
	}
	readCtx, end := context.WithTimeout(context.Background(), time.Second)
	defer end()
	return runtime.savedSend(readCtx, chat, command.CommandID)
}

// sendCapture returns the cached WhatsApp source capture of an account this
// open connection may send from.
func (runtime *Runtime) sendCapture(connectionID, generation, accountID string) (whatsAppCapture, error) {
	if runtime.closed || runtime.network != "whatsapp" || runtime.whatsAppSource == nil || connectionID != runtime.connectionID || generation != runtime.generation {
		return whatsAppCapture{}, errors.New("stale or foreign send handle")
	}
	if accountID == "" || len(accountID) > 256 || !utf8.ValidString(accountID) || strings.ContainsRune(accountID, '\x00') {
		return whatsAppCapture{}, errors.New("invalid send account")
	}
	capture, err := runtime.whatsAppSource.capture(accountID)
	if err != nil {
		return whatsAppCapture{}, err
	}
	if runtime.bridge.GetCachedUserLoginByID(networkid.UserLoginID(accountID)) != capture.login {
		return whatsAppCapture{}, errors.New("source capture no longer cached")
	}
	return capture, nil
}
