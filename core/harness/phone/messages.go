package phone

import (
	"encoding/binary"
	"errors"
	"fmt"
	"strconv"
	"sync"

	"go.mau.fi/libsignal/ecc"
	"go.mau.fi/libsignal/keys/identity"
	"go.mau.fi/libsignal/keys/prekey"
	"go.mau.fi/libsignal/protocol"
	signalSession "go.mau.fi/libsignal/session"
	"go.mau.fi/libsignal/util/optional"
	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waWa6"
	"go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

// linkedCompanion is a companion its account's phone linked, with the phone's side of their Signal session, which
// outlives any one Noise connection.
type linkedCompanion struct {
	phone  *Phone
	lid    types.JID
	mu     sync.Mutex
	cipher *signalSession.Cipher
}

// link links the companion that is jid, whose LID is p.lid, from bundle, the keys it gave the server: the phone starts
// its session with the companion from them, and the fake logs the companion in with its LID from then on.
func (p *Phone) link(jid types.JID, bundle *prekey.Bundle) error {
	address := p.lid.SignalAddress()
	builder := signalSession.NewBuilderFromSignal(p.store, address, store.SignalProtobufSerializer)
	if err := builder.ProcessBundle(p.server.ctx, bundle); err != nil {
		return fmt.Errorf("setting up the phone's Signal session: %w", err)
	}
	companion := &linkedCompanion{phone: p, lid: p.lid, cipher: signalSession.NewCipher(builder, address)}
	p.server.mu.Lock()
	defer p.server.mu.Unlock()
	p.server.companions[jid] = companion
	return nil
}

// buildBundle is the keys device, whose LID is lid, gave the server: its identity and signed prekey, and no one-time
// prekey, as each case starts one session.
func buildBundle(device *store.Device, lid types.JID) *prekey.Bundle {
	signed := device.SignedPreKey
	return prekey.NewBundle(device.RegistrationID, uint32(lid.Device), optional.NewEmptyUint32(), signed.KeyID, nil,
		ecc.NewDjbECPublicKey(*signed.Pub), *signed.Signature,
		identity.NewKey(ecc.NewDjbECPublicKey(*device.IdentityKey.Pub)))
}

// buildRegisteredBundle is the keys a pairing companion, whose LID is lid, gave the server in its registration payload,
// as whatsmeow's store/clientpayload.go writes them: its registration id, identity and signed prekey.
func buildRegisteredBundle(keys *waWa6.ClientPayload_DevicePairingRegistrationData, lid types.JID) (*prekey.Bundle, error) {
	regID, keyID, ident, pub, sig := keys.GetERegid(), keys.GetESkeyID(), keys.GetEIdent(), keys.GetESkeyVal(),
		keys.GetESkeySig()
	if len(regID) != 4 || len(keyID) != 3 || len(ident) != 32 || len(pub) != 32 || len(sig) != 64 {
		return nil, errors.New("a pairing companion's registration payload holds no keys")
	}
	return prekey.NewBundle(binary.BigEndian.Uint32(regID), uint32(lid.Device), optional.NewEmptyUint32(),
		binary.BigEndian.Uint32(append([]byte{0}, keyID...)), nil, ecc.NewDjbECPublicKey([32]byte(pub)), [64]byte(sig),
		identity.NewKey(ecc.NewDjbECPublicKey([32]byte(ident)))), nil
}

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
	companion, transport := s.findLinkedSocket(to)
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

// send encrypts a message from the phone to its companion and writes its stanza.
func (c *linkedCompanion) send(transport *noiseTransport, attrs waBinary.Attrs, message *waE2E.Message) error {
	body, err := proto.Marshal(message)
	if err != nil {
		return err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	// Version 2 requires a trailing pad. A one-byte pad is sufficient.
	sealed, err := c.cipher.Encrypt(c.phone.server.ctx, append(body, 1))
	if err != nil {
		return err
	}
	// Until the companion has answered the phone over their session, each message carries the prekey envelope; once
	// the companion has sent to the phone, it is a plain message.
	kind := "msg"
	if sealed.Type() == protocol.PREKEY_TYPE {
		kind = "pkmsg"
	}
	return transport.write(waBinary.Node{Tag: "message", Attrs: attrs, Content: []waBinary.Node{{
		Tag: "enc", Attrs: waBinary.Attrs{"v": "2", "type": kind}, Content: sealed.Serialize(),
	}}})
}

func (s *Server) findLinkedSocket(to types.JID) (*linkedCompanion, *noiseTransport) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for open := range s.sessions {
		if open.jid == to && !open.silent.Load() {
			return s.companions[to], open.transport
		}
	}
	return nil, nil
}
