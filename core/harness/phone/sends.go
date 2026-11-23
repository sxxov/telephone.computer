package phone

import (
	"encoding/binary"
	"errors"
	"fmt"
	"strconv"
	"time"

	"go.mau.fi/libsignal/ecc"
	"go.mau.fi/libsignal/protocol"
	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
)

// Send is a message a companion sent, as the fake took it: its id, where it went and its type, and the message the
// account's phone opened, which the companion encrypted for its own devices; nil when the fake keeps no phone of the
// companion's account.
type Send struct {
	ID      types.MessageID
	To      types.JID
	Type    string
	Message *waE2E.Message
}

// ListSends is each message a companion sent since the last call, in the order the fake took them.
func (s *Server) ListSends() []Send {
	s.mu.Lock()
	defer s.mu.Unlock()
	sent := s.sends
	s.sends = nil
	return sent
}

// AnswerSend has the fake acknowledge the next message a companion sends, of those it has not acknowledged yet, as
// sent at at, as WhatsApp's server stamps it. A message the fake was told of no time for is acknowledged at its own.
func (s *Server) AnswerSend(at time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.answers = append(s.answers, at)
}

// acceptSend takes node, a message the companion on open sent: the fake keeps it, with what the account's phone opened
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
	if companion != nil {
		message, err := companion.open(node)
		if err != nil {
			return waBinary.Node{}, fmt.Errorf("the phone opening message %s: %w", sent.ID, err)
		}
		sent.Message = message
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.sends = append(s.sends, sent)
	at := formatNow()
	if len(s.answers) > 0 {
		at, s.answers = strconv.FormatInt(s.answers[0].Unix(), 10), s.answers[1:]
	}
	return waBinary.Node{Tag: "ack", Attrs: waBinary.Attrs{"class": "message", "id": sent.ID, "t": at}}, nil
}

// open opens what node, the companion's message, holds for its phone, the participant that is the phone's device
// under the account's number or LID, and returns the message the companion sent, which whatsmeow wraps for its own
// devices in a device-sent message. A peer message, such as an on-demand history request, is the phone's alone: its
// one enc is the message itself. A message that holds nothing for the phone opens to nil.
func (c *linkedCompanion) open(node *waBinary.Node) (*waE2E.Message, error) {
	if node.AttrGetter().OptionalString("category") == "peer" {
		return c.openPeer(node.GetChildByTag("enc"))
	}
	participants, ok := node.GetOptionalChildByTag("participants")
	if !ok {
		return nil, nil
	}
	for _, to := range participants.GetChildren() {
		if jid, _ := to.Attrs["jid"].(types.JID); to.Tag != "to" || !c.phone.is(jid) {
			continue
		}
		enc := to.GetChildByTag("enc")
		ciphertext, _ := enc.Content.([]byte)
		plaintext, err := c.decrypt(fmt.Sprint(enc.Attrs["type"]), ciphertext)
		if err != nil {
			return nil, err
		}
		if plaintext, err = unpad(plaintext); err != nil {
			return nil, err
		}
		var wrapped waE2E.Message
		if err := proto.Unmarshal(plaintext, &wrapped); err != nil {
			return nil, err
		}
		if wrapped.GetDeviceSentMessage().GetMessage() == nil {
			return nil, errors.New("a message to the account's own phone with no device-sent message")
		}
		return wrapped.GetDeviceSentMessage().GetMessage(), nil
	}
	return nil, nil
}

// openPeer opens enc, a peer message's, which whatsmeow encrypts to the phone with no device-sent envelope.
func (c *linkedCompanion) openPeer(enc waBinary.Node) (*waE2E.Message, error) {
	ciphertext, _ := enc.Content.([]byte)
	plaintext, err := c.decrypt(fmt.Sprint(enc.Attrs["type"]), ciphertext)
	if err != nil {
		return nil, err
	}
	if plaintext, err = unpad(plaintext); err != nil {
		return nil, err
	}
	message := new(waE2E.Message)
	return message, proto.Unmarshal(plaintext, message)
}

// decrypt is the plaintext of a Signal message of kind, pkmsg or msg, from the companion to its phone.
func (c *linkedCompanion) decrypt(kind string, ciphertext []byte) ([]byte, error) {
	serializer := store.SignalProtobufSerializer
	c.mu.Lock()
	defer c.mu.Unlock()
	switch kind {
	case "pkmsg":
		message, err := protocol.NewPreKeySignalMessageFromBytes(ciphertext, serializer.PreKeySignalMessage,
			serializer.SignalMessage)
		if err != nil {
			return nil, err
		}
		return c.cipher.DecryptMessage(c.phone.server.ctx, message)
	case "msg":
		message, err := protocol.NewSignalMessageFromBytes(ciphertext, serializer.SignalMessage)
		if err != nil {
			return nil, err
		}
		return c.cipher.Decrypt(c.phone.server.ctx, message)
	}
	return nil, fmt.Errorf("an enc of type %q", kind)
}

// unpad takes off the padding whatsmeow puts after a version 2 plaintext: as many bytes as the last byte says.
func unpad(plaintext []byte) ([]byte, error) {
	if len(plaintext) == 0 || int(plaintext[len(plaintext)-1]) == 0 ||
		int(plaintext[len(plaintext)-1]) > len(plaintext) {
		return nil, errors.New("a plaintext with no padding")
	}
	return plaintext[:len(plaintext)-int(plaintext[len(plaintext)-1])], nil
}

// is says whether jid is p, the account's device 0, by its number or its LID.
func (p *Phone) is(jid types.JID) bool {
	return jid.Device == 0 && (jid.Server == types.DefaultUserServer && jid.User == p.user ||
		jid.Server == types.HiddenUserServer && jid.User == p.lid.User)
}

// findPhoneAt is the phone of a linked companion's account that is jid, or nil. s.mu is held.
func (s *Server) findPhoneAt(jid types.JID) *Phone {
	for _, companion := range s.companions {
		if companion.phone.is(jid) {
			return companion.phone
		}
	}
	return nil
}

// listDevices is the device list a usync query gets for user: the phone, for the account of a companion the fake
// linked, and no device for any other. whatsmeow leaves its own device out of a list, so the fake lists no companion.
func (s *Server) listDevices(user types.JID) []waBinary.Node {
	user.Device = 0
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.findPhoneAt(user) == nil {
		return nil
	}
	return []waBinary.Node{{Tag: "device", Attrs: waBinary.Attrs{"id": "0"}}}
}

// listKeys is the keys the server hands out for device, as WhatsApp answers a client starting a session: the phone's
// registration id, identity and signed prekey, or not found for a device the fake keeps no keys of. s.mu is held.
func (s *Server) listKeys(device types.JID) waBinary.Node {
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
