package whatsapptest

import (
	"errors"
	"strconv"

	"go.mau.fi/whatsmeow"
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

// AnswerSend has the fake acknowledge the client's message with response's ID as sent at response's time, as
// WhatsApp's server stamps it; a send it was not told of is acknowledged at the fake's own time.
func (s *Server) AnswerSend(response whatsmeow.SendResponse) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.sent[response.ID] = response.Timestamp
}

// sentAt is when the fake says the client's message id was sent.
func (s *Server) sentAt(id string) string {
	s.mu.Lock()
	at, told := s.sent[id]
	s.mu.Unlock()
	if !told {
		return now()
	}
	return strconv.FormatInt(at.Unix(), 10)
}
