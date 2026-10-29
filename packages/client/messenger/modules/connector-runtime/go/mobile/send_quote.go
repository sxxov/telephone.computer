package mobile

import (
	"context"

	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
	"maunium.net/go/mautrix/bridgev2/database"
)

// quotePreviewRunes bounds the text of the message a reply quotes, which WhatsApp shows the first lines of: a reply to
// a very long message carries its start, not all of it.
const quotePreviewRunes = 1000

// contextOf is the ContextInfo of the message a send converted to, which holds the reply's quote; nil for a message
// that cannot carry one.
func contextOf(message *waE2E.Message) *waE2E.ContextInfo {
	for _, carrier := range []interface{ GetContextInfo() *waE2E.ContextInfo }{
		message.GetExtendedTextMessage(), message.GetImageMessage(), message.GetVideoMessage(), message.GetAudioMessage(),
		message.GetDocumentMessage(), message.GetStickerMessage(), message.GetLocationMessage(), message.GetContactMessage(),
	} {
		if info := carrier.GetContextInfo(); info != nil {
			return info
		}
	}
	return nil
}

// quoteParticipant names the quoted message's sender the way the chat names its people: the bridge names it as the
// quoted message's id does, which may be a number in a chat of hidden ids or the reverse, and WhatsApp finds the quoted
// message only by its sender as the chat addresses them.
func quoteParticipant(ctx context.Context, client *whatsmeow.Client, chat, sender types.JID) types.JID {
	if client == nil || client.Store == nil || client.Store.LIDs == nil {
		return sender
	}
	switch {
	case chat.Server == types.HiddenUserServer && sender.Server == types.DefaultUserServer:
		if lid, err := client.Store.LIDs.GetLIDForPN(ctx, sender); err == nil && !lid.IsEmpty() {
			return lid
		}
	case chat.Server == types.DefaultUserServer && sender.Server == types.HiddenUserServer:
		if number, err := client.Store.LIDs.GetPNForLID(ctx, sender); err == nil && !number.IsEmpty() {
			return number
		}
	}
	return sender
}

// quoteInContext fills a reply's quote so WhatsApp shows it: the quoted message's text, which the bridge leaves empty,
// and its sender named as the chat names its people (C150). The stanza id and the sender are the bridge's, from the
// quoted message's own id.
func (runtime *Runtime) quoteInContext(ctx context.Context, client *whatsmeow.Client, converted *waE2E.Message, chat chatRef, reply *database.Message, quote sourceRef) error {
	info := contextOf(converted)
	if info == nil || reply == nil {
		return nil
	}
	part := ""
	if quote.PartID != nil {
		part = *quote.PartID
	}
	text, err := runtime.store.ReadQuoteText(ctx, chat.Network, chat.AccountID, chat.ConversationID, quote.MessageID, part, quotePreviewRunes)
	if err != nil {
		return err
	}
	if text != "" {
		info.QuotedMessage = &waE2E.Message{Conversation: proto.String(text)}
	}
	if parsed, err := waid.ParseMessageID(reply.ID); err == nil {
		info.Participant = proto.String(quoteParticipant(ctx, client, parsed.Chat, parsed.Sender).ToNonAD().String())
	}
	return nil
}
