package whatsapptest

import (
	"context"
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
	"go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

// linkedCompanion holds the phone's side of one Signal session, which outlives any one Noise connection.
type linkedCompanion struct {
	lid    types.JID
	mu     sync.Mutex
	cipher *signalSession.Cipher
}

func newLinkedCompanion(ctx context.Context, phone, device *store.Device, lid types.JID) (*linkedCompanion, error) {
	// Use the companion's public identity and signed prekey. The phone has its own identity and Signal store.
	signed := device.SignedPreKey
	bundle := prekey.NewBundle(device.RegistrationID, uint32(lid.Device), optional.NewEmptyUint32(), signed.KeyID,
		nil, ecc.NewDjbECPublicKey(*signed.Pub), *signed.Signature, identity.NewKey(ecc.NewDjbECPublicKey(*device.IdentityKey.Pub)))
	address := lid.SignalAddress()
	builder := signalSession.NewBuilderFromSignal(phone, address, store.SignalProtobufSerializer)
	if err := builder.ProcessBundle(ctx, bundle); err != nil {
		return nil, fmt.Errorf("setting up the phone's Signal session: %w", err)
	}
	return &linkedCompanion{lid: lid, cipher: signalSession.NewCipher(builder, address)}, nil
}

// ServePhoneMessage sends the account's primary phone's text or reaction to a companion made by LinkedWithLID.
// Whatsmeow reads the message off its socket, decrypts it, and unwraps the device-sent message itself.
func (s *Server) ServePhoneMessage(to types.JID, event *events.Message) error {
	info := event.Info
	switch info.Type {
	case "text", "reaction":
	default:
		return fmt.Errorf("unsupported phone message type %q", info.Type)
	}
	if event.RawMessage.GetDeviceSentMessage().GetMessage() == nil {
		return errors.New("missing device-sent message envelope")
	}
	companion, transport := s.linkedSocket(to)
	if transport == nil {
		return errors.New("the linked companion has no active socket")
	}
	if !info.IsFromMe || info.IsGroup || info.Sender != companion.lid.ToNonAD() {
		return errors.New("expected a direct message from the account's primary LID")
	}
	body, err := proto.Marshal(event.RawMessage)
	if err != nil {
		return err
	}
	companion.mu.Lock()
	defer companion.mu.Unlock()
	// Version 2 requires a trailing pad. A one-byte pad is sufficient.
	sealed, err := companion.cipher.Encrypt(s.ctx, append(body, 1))
	if err != nil {
		return err
	}
	// The companion has sent no Signal response, so each message still carries the prekey envelope.
	if sealed.Type() != protocol.PREKEY_TYPE {
		return errors.New("the phone's Signal message is not a prekey message")
	}
	attrs := waBinary.Attrs{"from": info.Sender, "recipient": info.Chat, "id": info.ID,
		"t": strconv.FormatInt(info.Timestamp.Unix(), 10), "type": info.Type, "notify": info.PushName}
	if !info.RecipientAlt.IsEmpty() {
		attrs["peer_recipient_pn"] = info.RecipientAlt
	}
	if info.Edit != "" {
		attrs["edit"] = string(info.Edit)
	}
	return transport.write(waBinary.Node{Tag: "message", Attrs: attrs, Content: []waBinary.Node{{
		Tag: "enc", Attrs: waBinary.Attrs{"v": "2", "type": "pkmsg"}, Content: sealed.Serialize(),
	}}})
}

func (s *Server) linkedSocket(to types.JID) (*linkedCompanion, *noiseTransport) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for open := range s.sessions {
		if open.jid == to && !open.silent.Load() {
			return s.companions[to], open.transport
		}
	}
	return nil, nil
}
