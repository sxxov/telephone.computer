package mobile

import (
	"context"
	"errors"
	"strconv"
	"time"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow/types"
	"maunium.net/go/mautrix/bridgev2/networkid"

	"telephone.computer/connector-runtime/localmatrix"
)

// sendTimeout bounds one send-status or reply-target read under runtime.mu.
const sendTimeout = 5 * time.Second

func (runtime *Runtime) sendScope(ctx context.Context, connectionID, generation string, chat chatRef) error {
	if runtime.closed || (runtime.network != "whatsapp" && !metaNetwork(runtime.network)) || chat.Network != runtime.network || connectionID != runtime.connectionID || generation != runtime.generation {
		return errors.New("stale or foreign send handle")
	}
	return runtime.requireLinkedAccount(ctx, chat.AccountID)
}

// nativeSendRecord projects one saved send. The command's text is shown only
// while the source has not echoed it: the echo carries the source's own copy,
// and a removed echo must not bring the text back.
func nativeSendRecord(view localmatrix.SendView) sendRecord {
	record := view.Record
	item := sendRecord{
		CommandID: record.Command.CommandID, Sequence: strconv.FormatInt(record.Sequence, 10),
		SubmittedAt: record.CreatedAt, DispatchStarted: record.DispatchStarted, Status: string(record.Status),
		Removed: view.Disposition == "removed",
	}
	if view.Disposition == "provisional" {
		text := record.Command.Text
		item.Text = &text
		if record.Command.ReplyToMessageID != "" {
			item.ReplyTo = &replyReference{MessageID: record.Command.ReplyToMessageID, PartID: record.Command.ReplyToPartID}
		}
		if attachment := record.Command.Attachment; attachment != nil {
			item.Attachment = &sendAttachmentSummary{Kind: attachment.Kind}
			if attachment.Name != "" {
				name := attachment.Name
				item.Attachment.Name = &name
			}
		}
	} else if view.Message != nil {
		item.Echo = &messageRef{MessageID: view.Message.MessageID, PartID: view.Message.PartID}
	}
	return item
}

func (runtime *Runtime) readSendView(ctx context.Context, chat chatRef, commandID string) (*localmatrix.SendView, error) {
	return runtime.store.ReadSendStatus(ctx, runtime.bridge.DB, chat.Network, chat.AccountID, chat.ConversationID, commandID)
}

func (runtime *Runtime) nativeReadSendStatus(request readSendStatusRequest) (readSendStatusResponse, error) {
	chat := chatRef{Network: request.Network, AccountID: request.AccountID, ConversationID: request.ConversationID}
	ctx, cancel := context.WithTimeout(context.Background(), sendTimeout)
	defer cancel()
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	if err := runtime.sendScope(ctx, request.ConnectionID, request.Generation, chat); err != nil {
		return readSendStatusResponse{}, err
	}
	view, err := runtime.readSendView(ctx, chat, request.CommandID)
	if err != nil {
		return readSendStatusResponse{}, err
	}
	response := readSendStatusResponse{CommandID: request.CommandID}
	if view != nil {
		record := nativeSendRecord(*view)
		response.Record = &record
	}
	return response, nil
}

// nativeListSends pages one chat's saved sends, newest first, within the
// native page byte budget; the first record is always returned.
func (runtime *Runtime) nativeListSends(request listSendsRequest) (listSendsResponse, error) {
	chat := chatRef{Network: request.Network, AccountID: request.AccountID, ConversationID: request.ConversationID}
	var before int64
	if request.BeforeSeq != nil {
		parsed, err := strconv.ParseInt(*request.BeforeSeq, 10, 64)
		if err != nil {
			return listSendsResponse{}, errNativeRequest
		}
		before = parsed
	}
	ctx, cancel := context.WithTimeout(context.Background(), sendTimeout)
	defer cancel()
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	if err := runtime.sendScope(ctx, request.ConnectionID, request.Generation, chat); err != nil {
		return listSendsResponse{}, err
	}
	views, err := runtime.store.ReadSendStatuses(ctx, runtime.bridge.DB, chat.Network, chat.AccountID, chat.ConversationID, before, int(request.Limit))
	if err != nil {
		return listSendsResponse{}, err
	}
	response := listSendsResponse{Records: make([]sendRecord, 0, len(views))}
	var budget pageBudget
	for index, view := range views {
		if index == int(request.Limit) {
			break
		}
		item := nativeSendRecord(view)
		fits, err := budget.admit(item)
		if err != nil {
			return listSendsResponse{}, err
		}
		if !fits {
			break
		}
		response.Records = append(response.Records, item)
	}
	if count := len(response.Records); count > 0 && count < len(views) {
		response.NextBeforeSeq = &response.Records[count-1].Sequence
	}
	return response, nil
}

// ownSendIDs names the message ids the user's own unechoed send can have in
// this chat, for a quote of it; empty unless the message id is the user's.
// The caller holds whatsAppSource.mu for reading.
func (runtime *Runtime) ownSendIDs(chat chatRef, messageID string) (string, []string) {
	capture, ok := runtime.whatsAppSource.captures[chat.AccountID]
	if !ok || runtime.whatsAppSource.historyClosed {
		return "", nil
	}
	client, isClient := capture.login.Client.(*wa.WhatsAppClient)
	parsed, err := waid.ParseMessageID(networkid.MessageID(messageID))
	if !isClient || err != nil || parsed.String() != networkid.MessageID(messageID) ||
		parsed.Chat.String() != chat.ConversationID || parsed.ID == "" || !client.IsOwnJID(parsed.Sender) {
		return "", nil
	}
	var ownIDs []string
	for _, sender := range []types.JID{capture.ownPN, capture.ownLID} {
		if !sender.IsEmpty() {
			ownIDs = append(ownIDs, string(waid.MakeMessageID(parsed.Chat, sender, parsed.ID)))
		}
	}
	return string(parsed.ID), ownIDs
}

// nativeReadReplyTarget reads whether a message can be quoted and replied to,
// with the part and revision a send must name. It never connects the source.
func (runtime *Runtime) nativeReadReplyTarget(request readReplyTargetRequest) (readReplyTargetResponse, error) {
	chat := chatRef{Network: request.Network, AccountID: request.AccountID, ConversationID: request.ConversationID}
	revision := ""
	if request.RevisionID != nil {
		revision = *request.RevisionID
	}
	ctx, cancel := context.WithTimeout(context.Background(), sendTimeout)
	defer cancel()
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	if err := runtime.sendScope(ctx, request.ConnectionID, request.Generation, chat); err != nil {
		return readReplyTargetResponse{}, err
	}
	var rawID string
	var ownIDs []string
	if runtime.whatsAppSource != nil {
		// The captured identity stays fixed until the display read ends.
		runtime.whatsAppSource.mu.RLock()
		defer runtime.whatsAppSource.mu.RUnlock()
		rawID, ownIDs = runtime.ownSendIDs(chat, request.MessageID)
	}
	target, err := runtime.store.ReadReplyDisplay(ctx, runtime.bridge.DB, chat.Network, chat.AccountID, chat.ConversationID, request.MessageID, request.PartID, revision, rawID, ownIDs)
	if err != nil {
		return readReplyTargetResponse{}, err
	}
	response := readReplyTargetResponse{Kind: target.Kind}
	switch target.Kind {
	case "observed":
		part, text := target.Message.PartID, target.Message.Text
		response.CanReply, response.PartID, response.Text = target.CanReply, &part, &text
		// An original message has no revision; a send names only an edit's.
		if current := target.Message.RevisionID; current != "" && current != "0" {
			response.RevisionID = &current
		}
	case "accepted_local_send":
		commandID, text := target.CommandID, target.Text
		response.CommandID, response.Text = &commandID, &text
	}
	return response, nil
}
