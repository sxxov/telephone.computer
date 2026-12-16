package player

import (
	"encoding/binary"
	"fmt"
	"strconv"
	"time"

	"go.mau.fi/libsignal/ecc"
	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
)

// Send is a message a companion sent, as the player took it: its id, where it went and its type, and the message the
// account's phone opened, which the companion encrypted for its own devices; nil when the player keeps no phone of the
// companion's account, and for a message to a group, whose sender keys the player does not keep.
type Send struct {
	ID      types.MessageID
	To      types.JID
	Type    string
	Message *waE2E.Message
}

// ListSends is each message a companion sent since the last call, in the order the player took them.
func (s *Server) ListSends() []Send {
	s.mu.Lock()
	defer s.mu.Unlock()
	sent := s.sends
	s.sends = nil
	return sent
}

// RefuseNextSend has the player refuse the next message a companion sends, answering it with the error code, as
// WhatsApp's server answers a message it does not take: whatsmeow fails the send with ErrServerReturnedError, and
// the bridge's connector reads the code as a temporary or a permanent failure. The player keeps the message out of
// ListSends and in ListRefusedSends.
func (s *Server) RefuseNextSend(code int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.refusals = append(s.refusals, code)
}

// ListRefusedSends is each message the player refused (RefuseNextSend) since the last call, in the order it refused them.
func (s *Server) ListRefusedSends() []Send {
	s.mu.Lock()
	defer s.mu.Unlock()
	refused := s.refused
	s.refused = nil
	return refused
}

// HoldNextSend makes the next send show in ListSends while its acknowledgement waits for AnswerSend.
func (s *Server) HoldNextSend() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.heldAck = make(chan time.Time, 1)
}

// AnswerSend has the player acknowledge the next message a companion sends, of those it has not acknowledged yet, as
// sent at at, as WhatsApp's server stamps it. A message the player was told of no time for is acknowledged at its own.
func (s *Server) AnswerSend(at time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.heldAck != nil {
		s.heldAck <- at
		s.heldAck = nil
		return
	}
	s.answers = append(s.answers, at)
}

// acceptSend takes node, a message the companion on open sent: the player keeps it, with what the account's phone opened
// of it, and returns the ack that answers it.
func (s *Server) acceptSend(open *session, node *waBinary.Node) (waBinary.Node, error) {
	attrs := node.AttrGetter()
	sent := Send{ID: attrs.String("id"), To: attrs.JID("to"), Type: attrs.OptionalString("type")}
	if err := attrs.Error(); err != nil {
		return waBinary.Node{}, err
	}
	s.mu.Lock()
	companion := s.companions[open.jid]
	s.mu.Unlock()
	if companion != nil && sent.To.Server != types.GroupServer {
		message, err := companion.open(node)
		if err != nil {
			return waBinary.Node{}, fmt.Errorf("the phone opening message %s: %w", sent.ID, err)
		}
		sent.Message = message
	}
	s.mu.Lock()
	if len(s.refusals) > 0 {
		code := s.refusals[0]
		s.refusals = s.refusals[1:]
		s.refused = append(s.refused, sent)
		s.mu.Unlock()
		return waBinary.Node{Tag: "ack", Attrs: waBinary.Attrs{"class": "message", "id": sent.ID, "t": formatNow(),
			"error": strconv.Itoa(code)}}, nil
	}
	s.sends = append(s.sends, sent)
	held := s.heldAck
	at := formatNow()
	if len(s.answers) > 0 {
		at, s.answers = strconv.FormatInt(s.answers[0].Unix(), 10), s.answers[1:]
	}
	s.mu.Unlock()
	if held != nil {
		select {
		case answer := <-held:
			at = strconv.FormatInt(answer.Unix(), 10)
		case <-s.ctx.Done():
			return waBinary.Node{}, s.ctx.Err()
		}
	}
	return waBinary.Node{Tag: "ack", Attrs: waBinary.Attrs{"class": "message", "id": sent.ID, "t": at}}, nil
}

// findPhoneAt is the phone of a linked companion's account that is jid, or nil. s.mu is held.
func (s *Server) findPhoneAt(jid types.JID) *Phone {
	for _, companion := range s.companions {
		if companion.phone.isPhoneDevice(jid) {
			return companion.phone
		}
	}
	return nil
}

// listSendDevices is the device list a usync query gets for user: the phone, for the account of a companion the player
// linked, and no device for any other. whatsmeow leaves its own device out of a list, so the player lists no companion.
func (s *Server) listSendDevices(user types.JID) []waBinary.Node {
	user.Device = 0
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.findPhoneAt(user) == nil {
		return nil
	}
	return []waBinary.Node{{Tag: "device", Attrs: waBinary.Attrs{"id": "0"}}}
}

// listSendKeys is the keys the server hands out for device, as WhatsApp answers a client starting a session: the
// phone's registration id, identity and signed prekey, or not found for a device the player keeps no keys of. s.mu is
// held.
func (s *Server) listSendKeys(device types.JID) waBinary.Node {
	user := waBinary.Node{Tag: "user", Attrs: waBinary.Attrs{"jid": device}}
	phone := s.findPhoneAt(device)
	if phone == nil {
		user.Content = []waBinary.Node{{Tag: "error", Attrs: waBinary.Attrs{"code": "404", "text": "item-not-found"}}}
		return user
	}
	keys := phone.store
	user.Content = []waBinary.Node{
		{Tag: "registration", Content: binary.BigEndian.AppendUint32(nil, keys.RegistrationID)},
		{Tag: "type", Content: []byte{ecc.DjbType}},
		{Tag: "identity", Content: keys.IdentityKey.Pub[:]},
		{Tag: "skey", Content: []waBinary.Node{
			{Tag: "id", Content: binary.BigEndian.AppendUint32(nil, keys.SignedPreKey.KeyID)[1:]},
			{Tag: "value", Content: keys.SignedPreKey.Pub[:]},
			{Tag: "signature", Content: keys.SignedPreKey.Signature[:]},
		}},
	}
	return user
}
