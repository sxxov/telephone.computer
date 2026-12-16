package player

import (
	"errors"
	"fmt"
	"strconv"

	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
)

// ServePhoneMessage sends the account's primary phone's message to a companion made by LinkedWithLID: a text or a
// reaction the phone sent in a chat, in the device-sent envelope whatsmeow unwraps itself; or a protocol message to
// the account's own devices, of the peer category, such as a history notification, which has none. Whatsmeow reads
// the message off its socket and decrypts it.
func (s *Server) ServePhoneMessage(to types.JID, event *events.Message) error {
	info := event.Info
	peer := info.Category == "peer"
	switch {
	case peer && event.RawMessage.GetProtocolMessage() == nil:
		return errors.New("a peer message that is no protocol message")
	case !peer && info.Type != "text" && info.Type != "reaction":
		return fmt.Errorf("unsupported phone message type %q", info.Type)
	case !peer && event.RawMessage.GetDeviceSentMessage().GetMessage() == nil:
		return errors.New("missing device-sent message envelope")
	}
	companion, transport := s.findCompanionSocket(to)
	if transport == nil {
		return errors.New("the linked companion has no active socket")
	}
	if !info.IsFromMe || info.IsGroup || info.Sender != companion.lid.ToNonAD() {
		return errors.New("expected a direct message from the account's primary LID")
	}
	if peer && info.Chat != info.Sender {
		return errors.New("expected a peer message in the account's own chat")
	}
	// A peer message names no recipient: whatsmeow takes the account's own chat for it.
	attrs := waBinary.Attrs{"from": info.Sender, "id": info.ID, "t": strconv.FormatInt(info.Timestamp.Unix(), 10),
		"type": info.Type}
	if peer {
		attrs["category"] = info.Category
	} else {
		attrs["recipient"] = info.Chat
	}
	if info.PushName != "" {
		attrs["notify"] = info.PushName
	}
	if !info.RecipientAlt.IsEmpty() {
		attrs["peer_recipient_pn"] = info.RecipientAlt
	}
	if info.Edit != "" {
		attrs["edit"] = string(info.Edit)
	}
	return companion.send(transport, attrs, event.RawMessage)
}
