package mobile

import (
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
)

// echoOwnSend tells the connector of a message this phone has just sent, as
// WhatsApp tells the account's other devices of it. WhatsApp never delivers a
// send to the device that sent it (whatsmeow encrypts it for every device but
// its own), so without this the message would stay a saved send: never a
// message of the chat at its time among the person's, with no ticks and
// nothing a reply to it could quote (C150). The connector saves it as the
// account's own message, and the send's command binds to it by the id the
// send used (bindOwnSendProof), as it does to an echo from another device.
// The account's policy does not hear it: it is no sign of the primary phone.
func (source *nativeWhatsAppConnector) echoOwnSend(capture whatsAppCapture, chat types.JID, response whatsmeow.SendResponse, sent *waE2E.Message) {
	sender := response.Sender
	if sender.IsEmpty() {
		sender = capture.ownPN
	}
	// The source's time for the message, which the person sees; the ack names it.
	at := response.Timestamp
	if at.IsZero() {
		at = time.Now()
	}
	echo := &events.Message{
		Info: types.MessageInfo{
			MessageSource: types.MessageSource{Chat: chat, Sender: sender, IsFromMe: true, IsGroup: chat.Server == types.GroupServer},
			ID:            response.ID, ServerID: response.ServerID, Timestamp: at, PushName: capture.inner.Store.PushName,
		},
		RawMessage: sent,
	}
	echo.UnwrapRaw()
	// The handlers run within the dispatch, so the mark covers exactly them.
	source.ownEchoes.Store(echo, struct{}{})
	defer source.ownEchoes.Delete(echo)
	capture.inner.DangerousInternals().DispatchEvent(echo)
}
