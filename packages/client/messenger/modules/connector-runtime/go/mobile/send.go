package mobile

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
	"strconv"
	"strings"
	"telephone.computer/connector-runtime/localmatrix"
	"time"
	"unicode/utf8"
)

type sendCommand struct {
	Version      int        `json:"version"`
	ConnectionID string     `json:"connectionId"`
	Generation   string     `json:"generation"`
	CommandID    string     `json:"commandId"`
	Chat         chatRef    `json:"chat"`
	Text         string     `json:"text"`
	ReplyTo      *sourceRef `json:"replyTo,omitempty"`
}
type sendCursor struct {
	Version        int     `json:"version"`
	ConnectionID   string  `json:"connectionId"`
	Generation     string  `json:"generation"`
	Chat           chatRef `json:"chat"`
	BeforeSequence string  `json:"beforeSequence"`
}
type sendDisplay struct {
	Kind     string     `json:"kind"`
	Text     *string    `json:"text,omitempty"`
	ReplyTo  *sourceRef `json:"replyTo,omitempty"`
	Event    *pageEvent `json:"event,omitempty"`
	CanReply *bool      `json:"canReply,omitempty"`
	Source   *sourceRef `json:"source,omitempty"`
}
type sendRecord struct {
	CommandID           string                 `json:"commandId"`
	SourceTransactionID string                 `json:"sourceTransactionId"`
	EventID             string                 `json:"eventId"`
	Sequence            string                 `json:"sequence"`
	SubmittedAt         string                 `json:"submittedAt"`
	DispatchStarted     bool                   `json:"dispatchStarted"`
	Status              localmatrix.SendStatus `json:"status"`
	Display             sendDisplay            `json:"display"`
}
type sendStatus struct {
	Version      int         `json:"version"`
	ConnectionID string      `json:"connectionId"`
	Generation   string      `json:"generation"`
	Chat         chatRef     `json:"chat"`
	Kind         string      `json:"kind"`
	CommandID    string      `json:"commandId,omitempty"`
	Record       *sendRecord `json:"record,omitempty"`
}
type sendPage struct {
	Version      int          `json:"version"`
	ConnectionID string       `json:"connectionId"`
	Generation   string       `json:"generation"`
	Chat         chatRef      `json:"chat"`
	Items        []sendRecord `json:"items"`
	NextCursor   *sendCursor  `json:"nextCursor"`
}

func decodeSendChat(encoded string) (chatRef, error) {
	var chat chatRef
	if len(encoded) > 4096 || !utf8.ValidString(encoded) {
		return chat, errors.New("invalid send chat encoding")
	}
	if _, err := contextObject([]byte(encoded), []string{"network", "accountId", "conversationId"}); err != nil {
		return chat, errors.New("invalid send chat")
	}
	if json.Unmarshal([]byte(encoded), &chat) != nil || !validContextChat(chat) {
		return chat, errors.New("invalid send chat")
	}
	return chat, nil
}

func (runtime *Runtime) sendScope(ctx context.Context, connectionID, generation string, chat chatRef) error {
	if runtime.closed || runtime.network != "whatsapp" || chat.Network != runtime.network || connectionID != runtime.connectionID || generation != runtime.generation {
		return errors.New("stale or foreign send handle")
	}
	return runtime.requireLinkedAccount(ctx, chat.AccountID)
}
func (runtime *Runtime) projectSend(view localmatrix.SendView) sendRecord {
	record := view.Record
	display := sendDisplay{Kind: view.Disposition}
	if view.Disposition == "provisional" {
		display.Text = &record.Command.Text
		if record.Command.ReplyToMessageID != "" {
			display.ReplyTo = &sourceRef{Chat: chatRef{record.Command.Network, record.Command.AccountID, record.Command.PortalID}, MessageID: record.Command.ReplyToMessageID, PartID: record.Command.ReplyToPartID}
		}
	} else if view.Message != nil {
		item := projectLocalEvent(runtime.network, runtime.connectionID, runtime.generation, *view.Message)
		if view.Disposition == "removed" {
			display.Source = &item.Source
		} else {
			display.Event = &item
			display.CanReply = &view.CanReply
		}
	}
	return sendRecord{record.Command.CommandID, record.SourceTransactionID, record.EventID, strconv.FormatInt(record.Sequence, 10), record.CreatedAt, record.DispatchStarted, record.Status, display}
}
func (runtime *Runtime) readSendStatus(ctx context.Context, chat chatRef, commandID string) (string, error) {
	view, err := runtime.store.ReadSendStatus(ctx, runtime.bridge.DB, chat.Network, chat.AccountID, chat.ConversationID, commandID)
	if err != nil {
		return "", err
	}
	result := sendStatus{Version: 1, ConnectionID: runtime.connectionID, Generation: runtime.generation, Chat: chat, Kind: "absent", CommandID: commandID}
	if view != nil {
		record := runtime.projectSend(*view)
		result.Kind = "saved"
		result.CommandID = ""
		result.Record = &record
	}
	encoded, err := json.Marshal(result)
	if err != nil || len(encoded) > maxPageBytes {
		return "", errors.New("send status exceeds encoding bound")
	}
	return string(encoded), nil
}
func (runtime *Runtime) ReadLocalSendStatus(connectionID, generation, encodedChat, commandID string) (string, error) {
	chat, err := decodeSendChat(encodedChat)
	if err != nil {
		return "", err
	}
	if !localContextID(commandID, false) {
		return "", errors.New("invalid send command identity")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	if err = runtime.sendScope(ctx, connectionID, generation, chat); err != nil {
		return "", err
	}
	return runtime.readSendStatus(ctx, chat, commandID)
}
func (runtime *Runtime) ReadLocalSendStatuses(connectionID, generation, encodedChat, encodedCursor string, limit int) (string, error) {
	chat, err := decodeSendChat(encodedChat)
	if err != nil {
		return "", err
	}
	if limit < 1 || limit > localmatrix.MaxSendPageRecords || len(encodedCursor) > 4096 || !utf8.ValidString(encodedCursor) {
		return "", errors.New("invalid send page request")
	}
	var before int64
	if encodedCursor != "null" {
		object, decodeErr := contextObject([]byte(encodedCursor), []string{"version", "connectionId", "generation", "chat", "beforeSequence"})
		if decodeErr != nil {
			return "", errors.New("invalid send cursor")
		}
		if cursorChat, decodeErr := decodeSendChat(string(object["chat"])); decodeErr != nil || cursorChat != chat {
			return "", errors.New("foreign send cursor chat")
		}
		var cursor sendCursor
		if json.Unmarshal([]byte(encodedCursor), &cursor) != nil || cursor.Version != 1 || cursor.ConnectionID != connectionID || cursor.Generation != generation || cursor.Chat != chat || !recentEventCursor.MatchString(cursor.BeforeSequence) {
			return "", errors.New("foreign send cursor")
		}
		before, err = strconv.ParseInt(cursor.BeforeSequence, 10, 64)
		if err != nil || before <= 0 {
			return "", errors.New("invalid send ordinal")
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	if err = runtime.sendScope(ctx, connectionID, generation, chat); err != nil {
		return "", err
	}
	views, err := runtime.store.ReadSendStatuses(ctx, runtime.bridge.DB, chat.Network, chat.AccountID, chat.ConversationID, before, limit)
	if err != nil {
		return "", err
	}
	page := sendPage{Version: 1, ConnectionID: connectionID, Generation: generation, Chat: chat, Items: make([]sendRecord, 0, limit)}
	for index, view := range views {
		if index == limit {
			break
		}
		candidate := page
		candidate.Items = append(page.Items, runtime.projectSend(view))
		candidate.NextCursor = nil
		if index+1 < len(views) {
			candidate.NextCursor = &sendCursor{1, connectionID, generation, chat, strconv.FormatInt(view.Record.Sequence, 10)}
		}
		encoded, e := json.Marshal(candidate)
		if e != nil {
			return "", errors.New("send page encoding failed")
		}
		if len(encoded) > maxPageBytes {
			if len(page.Items) == 0 {
				return "", errors.New("send record exceeds page bound")
			}
			break
		}
		page = candidate
	}
	encoded, err := json.Marshal(page)
	if err != nil || len(encoded) > maxPageBytes {
		return "", errors.New("send page exceeds encoding bound")
	}
	return string(encoded), nil
}
func (runtime *Runtime) ReadLocalReplyTarget(connectionID, generation, encodedSource string) (string, error) {
	if len(encodedSource) > 4096 || !utf8.ValidString(encodedSource) {
		return "", errors.New("invalid reply encoding")
	}
	source, err := decodeContextSource([]byte(encodedSource))
	if err != nil {
		return "", errors.New("invalid reply source")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	if err = runtime.sendScope(ctx, connectionID, generation, source.Chat); err != nil {
		return "", err
	}
	var rawID string
	var ownIDs []string
	if runtime.whatsAppSource != nil {
		runtime.whatsAppSource.mu.RLock()
		defer runtime.whatsAppSource.mu.RUnlock()
		capture, ok := runtime.whatsAppSource.captures[source.Chat.AccountID]
		parsed, parseErr := waid.ParseMessageID(networkid.MessageID(source.MessageID))
		if ok && !runtime.whatsAppSource.historyClosed && parseErr == nil && parsed.String() == networkid.MessageID(source.MessageID) && parsed.Chat.String() == source.Chat.ConversationID && parsed.ID != "" &&
			((!capture.ownPN.IsEmpty() && parsed.Sender == capture.ownPN) || (!capture.ownLID.IsEmpty() && parsed.Sender == capture.ownLID)) {
			rawID = string(parsed.ID)
			for _, sender := range []types.JID{capture.ownPN, capture.ownLID} {
				if !sender.IsEmpty() {
					ownIDs = append(ownIDs, string(waid.MakeMessageID(parsed.Chat, sender, parsed.ID)))
				}
			}
		}
	}
	target, err := runtime.store.ReadReplyDisplay(ctx, runtime.bridge.DB, source.Chat.Network, source.Chat.AccountID, source.Chat.ConversationID, source.MessageID, source.PartID, source.RevisionID, rawID, ownIDs)
	if err != nil {
		return "", err
	}
	result := struct {
		Version      int        `json:"version"`
		ConnectionID string     `json:"connectionId"`
		Generation   string     `json:"generation"`
		Chat         chatRef    `json:"chat"`
		Source       sourceRef  `json:"source"`
		Kind         string     `json:"kind"`
		Event        *pageEvent `json:"event,omitempty"`
		CanReply     *bool      `json:"canReply,omitempty"`
		CommandID    string     `json:"commandId,omitempty"`
		Text         *string    `json:"text,omitempty"`
	}{Version: 1, ConnectionID: connectionID, Generation: generation, Chat: source.Chat, Source: source, Kind: target.Kind, CommandID: target.CommandID}
	if target.Kind == "observed" {
		item := projectLocalEvent(runtime.network, connectionID, generation, *target.Message)
		result.Event = &item
		result.CanReply = &target.CanReply
	} else if target.Kind == "accepted_local_send" {
		result.Text = &target.Text
	}
	encoded, err := json.Marshal(result)
	if err != nil || len(encoded) > 262144 {
		return "", errors.New("reply display exceeds encoding bound")
	}
	return string(encoded), err
}

func (runtime *Runtime) SendLocalMessage(connectionID, generation, encodedCommand string) (result string, resultErr error) {
	var request sendCommand
	if len(encodedCommand) > 256*1024 || !utf8.ValidString(encodedCommand) {
		return "", errors.New("invalid send command encoding")
	}
	object, err := contextObject([]byte(encodedCommand), []string{"version", "connectionId", "generation", "commandId", "chat", "text", "replyTo"})
	if err != nil {
		return "", errors.New("invalid send command")
	}
	chat, err := decodeSendChat(string(object["chat"]))
	if err != nil {
		return "", err
	}
	if json.Unmarshal([]byte(encodedCommand), &request) != nil || request.Version != 1 || request.ConnectionID != connectionID || request.Generation != generation || !localContextID(request.CommandID, false) {
		return "", errors.New("invalid send command handle")
	}
	if raw, present := object["replyTo"]; present {
		reply, e := decodeContextSource(raw)
		if e != nil || reply.Chat != chat {
			return "", errors.New("foreign reply source")
		}
		request.ReplyTo = &reply
	}
	command := localmatrix.SendCommand{Network: chat.Network, AccountID: chat.AccountID, PortalID: chat.ConversationID, CommandID: request.CommandID, Text: request.Text}
	if request.ReplyTo != nil {
		command.ReplyToMessageID = request.ReplyTo.MessageID
		command.ReplyToPartID = request.ReplyTo.PartID
	}
	runtime.mu.Lock()
	capture, err := runtime.preparationCapture(connectionID, generation, chat.AccountID)
	if err == nil && (chat.Network != "whatsapp" || capture.ownerID != string(localmatrix.OwnerID) || capture.bridgeID != localmatrix.WhatsAppBridgeID) {
		err = errors.New("foreign send account")
	}
	if err != nil {
		runtime.mu.Unlock()
		return "", err
	}
	if runtime.sendOps == nil {
		runtime.sendOps = make(map[*whatsmeow.Client]context.CancelFunc)
	}
	if _, busy := runtime.sendOps[capture.inner]; busy {
		runtime.mu.Unlock()
		return "", errors.New("source send busy")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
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
	target, err := waid.ParsePortalID(key.ID)
	if err != nil || target.Device != 0 || target.IsBot() || (target.Server != types.GroupServer && target.Server != types.HiddenUserServer) {
		return "", errors.New("unsupported ordinary send portal")
	}
	portal, err := runtime.bridge.DB.Portal.GetByKey(ctx, key)
	if err != nil || portal == nil || portal.MXID != runtime.bridge.Matrix.GenerateDeterministicRoomID(key) {
		return "", errors.New("send portal unavailable")
	}
	metadata, ok := portal.Metadata.(*waid.PortalMetadata)
	if !ok || metadata == nil || metadata.CommunityAnnouncementGroup || portal.ParentKey.ID != "" {
		return "", errors.New("nonordinary send portal")
	}
	var reply *database.Message
	if request.ReplyTo != nil {
		reply, err = runtime.store.ReadReplyTarget(ctx, runtime.bridge.DB, chat.Network, chat.AccountID, chat.ConversationID, request.ReplyTo.MessageID, request.ReplyTo.PartID, request.ReplyTo.RevisionID)
		if err != nil || reply == nil {
			return "", errors.New("reply target changed or unavailable")
		}
	}
	var epoch string
	err = runtime.db.QueryRowContext(ctx, `SELECT epoch FROM local_account_lineage WHERE network='whatsapp' AND account_id=? AND owner_id=? AND connection_id=? AND bridge_id='`+localmatrix.WhatsAppBridgeID+`'`, chat.AccountID, localmatrix.OwnerID, connectionID).Scan(&epoch)
	if err != nil {
		return "", errors.New("send lineage unavailable")
	}
	rawID := string(runtime.whatsAppSource.GenerateTransactionID(localmatrix.OwnerID, portal.MXID, event.EventMessage))
	saved, newClaim, err := runtime.store.ClaimLinkedSend(ctx, command, rawID, database.NetworkTxnMXIDPrefix+rawID, epoch)
	if err != nil {
		return "", err
	}
	if !newClaim {
		return runtime.readSendStatus(ctx, chat, command.CommandID)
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
			result = ""
			resultErr = errors.Join(resultErr, errors.New("pre-invocation send requires recovery"))
			return
		}
		readCtx, end := context.WithTimeout(context.Background(), time.Second)
		defer end()
		result, resultErr = runtime.readSendStatus(readCtx, chat, command.CommandID)
	}()
	if !strings.HasPrefix(saved.SourceTransactionID, "3EB0") || len(saved.SourceTransactionID) != 22 || strings.ToUpper(saved.SourceTransactionID) != saved.SourceTransactionID || saved.EventID != database.NetworkTxnMXIDPrefix+saved.SourceTransactionID {
		return "", errors.New("invalid saved source transaction")
	}
	if _, err = hex.DecodeString(saved.SourceTransactionID); err != nil {
		return "", errors.New("invalid saved source transaction")
	}
	content := &event.MessageEventContent{MsgType: event.MsgText, Body: saved.Command.Text, BeeperLinkPreviews: []*event.BeeperLinkPreview{}}
	evt := &event.Event{ID: id.EventID(saved.EventID), RoomID: portal.MXID, Sender: localmatrix.OwnerID, Type: event.EventMessage, Content: event.Content{Parsed: content}}
	converted, extra, err := runtime.whatsAppSource.MsgConv.ToWhatsApp(ctx, capture.inner, evt, content, reply, nil, &bridgev2.Portal{Bridge: runtime.bridge, Portal: portal})
	if err != nil {
		return "", errors.New("send conversion failed")
	}
	if converted == nil || extra == nil || extra.Peer || !extra.InlineBotJID.IsEmpty() || extra.Meta != nil {
		return "", errors.New("unsupported converted operation")
	}
	extra.ID = types.MessageID(saved.SourceTransactionID)
	extra.Timeout = 5 * time.Second
	if request.ReplyTo != nil {
		current, e := runtime.store.ReadReplyTarget(ctx, runtime.bridge.DB, chat.Network, chat.AccountID, chat.ConversationID, request.ReplyTo.MessageID, request.ReplyTo.PartID, request.ReplyTo.RevisionID)
		if e != nil || current == nil || current.RowID != reply.RowID {
			return "", errors.New("reply target changed")
		}
	}
	runtime.mu.Lock()
	runtime.whatsAppSource.mu.RLock()
	current := !runtime.closed && runtime.whatsAppSource.current(capture) && ctx.Err() == nil
	runtime.whatsAppSource.mu.RUnlock()
	runtime.mu.Unlock()
	if !current {
		return "", errors.New("send capture changed")
	}
	if _, err = runtime.store.BeginSendDispatch(ctx, chat.AccountID, command.CommandID, saved.SourceTransactionID); err != nil {
		return "", err
	}
	marked = true
	response, sourceErr := capture.inner.SendMessage(ctx, target, converted, *extra)
	next := localmatrix.SendOutcomeUnknown
	if sourceErr == nil && response.ID == types.MessageID(saved.SourceTransactionID) && response.Chat == target {
		next = localmatrix.SendSourceConfirmed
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
		return "", errors.New("send outcome requires recovery")
	}
	readCtx, end := context.WithTimeout(context.Background(), time.Second)
	defer end()
	return runtime.readSendStatus(readCtx, chat, command.CommandID)
}
