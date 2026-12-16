package player

import (
	"time"

	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/types"
)

// Read is a read receipt a companion sent, as the player took it: the messages it names, in the order the node lists
// them, the chat it went to, the participant whose messages they are (a group's), whether it is whatsmeow's
// "read-self" (the account's read receipts turned off, which tells no sender) and the time it carries.
type Read struct {
	IDs         []types.MessageID
	Chat        types.JID
	Participant types.JID
	Self        bool
	At          time.Time
}

// ListReads is each read a companion sent since the last call, in the order the player took them.
func (s *Server) ListReads() []Read {
	s.mu.Lock()
	defer s.mu.Unlock()
	reads := s.reads
	s.reads = nil
	return reads
}

// recordRead keeps node, a "read" or "read-self" receipt a companion sent. It answers nothing: WhatsApp's server
// relays a read to the sender, and no client waits on that.
func (s *Server) recordRead(node *waBinary.Node) error {
	attrs := node.AttrGetter()
	read := Read{IDs: []types.MessageID{attrs.String("id")}, Chat: attrs.JID("to"),
		Participant: attrs.OptionalJIDOrEmpty("participant"), Self: attrs.String("type") == "read-self",
		At: time.Unix(attrs.Int64("t"), 0)}
	if err := attrs.Error(); err != nil {
		return err
	}
	if list, ok := node.GetOptionalChildByTag("list"); ok {
		for _, item := range list.GetChildren() {
			read.IDs = append(read.IDs, item.AttrGetter().String("id"))
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.reads = append(s.reads, read)
	return nil
}
