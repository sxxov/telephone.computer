package mobile

import (
	"context"
	"errors"
	"time"

	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"maunium.net/go/mautrix/bridgev2/networkid"

	"telephone.computer/connector-runtime/readmodel"
)

// readReceiptMessages bounds the messages one marking of a chat read tells the source of: the newest ones, which is all
// WhatsApp needs to clear the chat on the account's phone.
const readReceiptMessages = 200

// nativeMarkChatRead marks a chat read on this phone: the position the chats list counts unread messages from moves to
// the chat's newest message (C150). It then tells WhatsApp the messages it newly covered were read, as WhatsApp does when
// a chat is opened, so the account's phone clears the chat and the senders see them read (WhatsApp's own read-receipts
// privacy setting decides what they see, and whatsmeow applies it). The local position is the truth: a source that cannot
// be told now (the account is offline, or a send is in flight) is not an error.
func (runtime *Runtime) nativeMarkChatRead(request markChatReadRequest) (markChatReadResponse, error) {
	if _, err := runtime.readerFor(request.Network, request.ConnectionID, request.Generation); err != nil {
		return markChatReadResponse{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), readmodel.ReadTimeout)
	defer cancel()
	read, err := runtime.store.MarkChatRead(ctx, runtime.network, request.ChatKey, readReceiptMessages)
	if err != nil {
		return markChatReadResponse{}, err
	}
	if runtime.network != "whatsapp" || len(read.Unread) == 0 {
		return markChatReadResponse{Outcome: "done"}, nil
	}
	chat := chatRef{Network: runtime.network, AccountID: read.AccountID, ConversationID: read.PortalID}
	err = runtime.runSourceAction(request.ConnectionID, request.Generation, chat, "markRead", false,
		func(ctx context.Context, target actionTarget) error {
			if target.capture == nil {
				return refused("no source connection")
			}
			chatJID, err := waid.ParsePortalID(target.portal.ID)
			if err != nil {
				return refused("not a WhatsApp chat")
			}
			return tellRead(ctx, target.capture.inner, chatJID, read.Unread)
		})
	switch {
	case err == nil:
	case errors.Is(err, errSendUnavailable), errors.Is(err, errSendRefused), errors.Is(err, whatsmeow.ErrNotConnected):
		// Logged by runSourceAction; the chat stays read here.
	default:
		return markChatReadResponse{}, err
	}
	return markChatReadResponse{Outcome: "done"}, nil
}

// tellRead sends WhatsApp one read receipt for each sender among the messages, the ids of that sender's in one receipt.
func tellRead(ctx context.Context, client *whatsmeow.Client, chat types.JID, messageIDs []string) error {
	bySender := map[types.JID][]types.MessageID{}
	var senders []types.JID
	for _, id := range messageIDs {
		parsed, err := waid.ParseMessageID(networkid.MessageID(id))
		if err != nil {
			continue
		}
		sender := parsed.Sender.ToNonAD()
		if _, seen := bySender[sender]; !seen {
			senders = append(senders, sender)
		}
		bySender[sender] = append(bySender[sender], parsed.ID)
	}
	now := time.Now()
	for _, sender := range senders {
		if err := client.MarkRead(ctx, bySender[sender], now, chat, sender); err != nil {
			return err
		}
	}
	return nil
}
