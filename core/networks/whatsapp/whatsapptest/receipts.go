package whatsapptest

import (
	"errors"
	"strconv"

	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
)

// ServeReceipt sends receipt to a companion made by LinkedWithLID, as WhatsApp's server relays one to a chat outside
// a group: from its sender's device, about its first message and the rest in a list, with the account whose message
// it is as recipient when it has one. Whatsmeow reads the event back off its socket.
func (s *Server) ServeReceipt(to types.JID, receipt *events.Receipt) error {
	if receipt.IsGroup {
		return errors.New("a group's receipt names its participants, which the fake does not serve yet")
	}
	if len(receipt.MessageIDs) == 0 {
		return errors.New("a receipt about no message")
	}
	_, transport := s.linkedSocket(to)
	if transport == nil {
		return errors.New("the linked companion has no active socket")
	}
	attrs := waBinary.Attrs{"from": receipt.Sender, "id": receipt.MessageIDs[0],
		"t": strconv.FormatInt(receipt.Timestamp.Unix(), 10)}
	if receipt.Type != "" {
		attrs["type"] = string(receipt.Type)
	}
	if !receipt.MessageSender.IsEmpty() {
		attrs["recipient"] = receipt.MessageSender
	}
	var content []waBinary.Node
	if more := receipt.MessageIDs[1:]; len(more) > 0 {
		items := make([]waBinary.Node, len(more))
		for i, id := range more {
			items[i] = waBinary.Node{Tag: "item", Attrs: waBinary.Attrs{"id": id}}
		}
		content = []waBinary.Node{{Tag: "list", Content: items}}
	}
	return transport.write(waBinary.Node{Tag: "receipt", Attrs: attrs, Content: content})
}
