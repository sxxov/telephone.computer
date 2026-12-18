package player

import (
	"encoding/binary"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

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

	"telephone.computer/core/replay"
)

// linkedCompanion is a companion its account's phone linked, with the phone's side of their Signal session, which
// outlives any one Noise connection.
type linkedCompanion struct {
	phone  *Phone
	lid    types.JID
	mu     sync.Mutex
	cipher *signalSession.Cipher
}

// FindCompanion returns the companion the phone pairs, as WhatsApp names it once paired: the account's number, with
// the device its LID names. ServePhoneMessage sends to it.
func (p *Phone) FindCompanion() types.JID {
	return types.JID{User: p.user, Device: p.lid.Device, Server: types.DefaultUserServer}
}

// MakeCompanionLID returns the LID of the companion a case recorded, from account, the sender of the case's messages
// from the phone: the account's LID, with the device a case's companion is.
func MakeCompanionLID(account types.JID) types.JID {
	return types.JID{User: account.User, Device: 1, Server: account.Server}
}

// FindRecordedCompanion returns the recording client's own LID, with its device, as a case's first send names it: the
// companion the case's phone links (Server.AddPhoneWithLID), so the replay's client is the recording's.
func FindRecordedCompanion(entries []replay.RecordingEntry) (types.JID, error) {
	for _, entry := range entries {
		if send, ok := entry.Decoded.(*replay.SendResult); ok {
			if sender := send.Response.Sender; sender.Server == types.HiddenUserServer {
				return sender, nil
			}
			break
		}
	}
	return types.EmptyJID, errors.New("player: the case's first send is not by the client's LID")
}

// linkCompanion links the companion that is jid, whose LID is p.lid, from bundle, the keys it gave the server: the
// phone starts its session with the companion from them, and the player logs the companion in with its LID from then on.
func (p *Phone) linkCompanion(jid types.JID, bundle *prekey.Bundle) error {
	address := p.lid.SignalAddress()
	// The player links every companion of an account as one device, where WhatsApp numbers each anew, so a companion
	// linked again after it unlinked comes with an identity the phone has not seen there: the phone forgets the old
	// one, as a phone forgets a device it unlinked, rather than refuse the new one as untrusted.
	forgot := errors.Join(p.store.Identities.DeleteIdentity(p.server.ctx, address.String()),
		p.store.Sessions.DeleteSession(p.server.ctx, address.String()))
	if forgot != nil {
		return fmt.Errorf("forgetting the companion the phone linked before: %w", forgot)
	}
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

// buildCompanionBundle is the keys device, whose LID is lid, gave the server: its identity and signed prekey, and no
// one-time prekey, as each case starts one session.
func buildCompanionBundle(device *store.Device, lid types.JID) *prekey.Bundle {
	signed := device.SignedPreKey
	return prekey.NewBundle(device.RegistrationID, uint32(lid.Device), optional.NewEmptyUint32(), signed.KeyID, nil,
		ecc.NewDjbECPublicKey(*signed.Pub), *signed.Signature,
		identity.NewKey(ecc.NewDjbECPublicKey(*device.IdentityKey.Pub)))
}

// buildRegisteredCompanionBundle is the keys a pairing companion, whose LID is lid, gave the server in its registration
// payload, as whatsmeow's store/clientpayload.go writes them: its registration id, identity and signed prekey.
func buildRegisteredCompanionBundle(keys *waWa6.ClientPayload_DevicePairingRegistrationData, lid types.JID) (
	*prekey.Bundle, error,
) {
	regID, keyID, ident, pub, sig := keys.GetERegid(), keys.GetESkeyID(), keys.GetEIdent(), keys.GetESkeyVal(),
		keys.GetESkeySig()
	if len(regID) != 4 || len(keyID) != 3 || len(ident) != 32 || len(pub) != 32 || len(sig) != 64 {
		return nil, errors.New("a pairing companion's registration payload holds no keys")
	}
	return prekey.NewBundle(binary.BigEndian.Uint32(regID), uint32(lid.Device), optional.NewEmptyUint32(),
		binary.BigEndian.Uint32(append([]byte{0}, keyID...)), nil, ecc.NewDjbECPublicKey([32]byte(pub)), [64]byte(sig),
		identity.NewKey(ecc.NewDjbECPublicKey([32]byte(ident)))), nil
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
	// Until the companion has answered the phone over their session, each message carries the prekey envelope; once the
	// companion has sent to the phone, it is a plain message.
	kind := "msg"
	if sealed.Type() == protocol.PREKEY_TYPE {
		kind = "pkmsg"
	}
	return transport.write(waBinary.Node{Tag: "message", Attrs: attrs, Content: []waBinary.Node{{
		Tag: "enc", Attrs: waBinary.Attrs{"v": "2", "type": kind}, Content: sealed.Serialize(),
	}}})
}

// ListCompanions returns the companions linked to the player's accounts, as their Linked devices lists show them: each
// one a phone linked, until it logs out.
func (s *Server) ListCompanions() []types.JID {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.SortedFunc(maps.Keys(s.companions), func(a, b types.JID) int {
		return strings.Compare(a.String(), b.String())
	})
}

// removeCompanion answers the query in which the companion on device's socket asks to be removed, as whatsmeow's
// Logout asks: the companion leaves its account's Linked devices. A companion may remove only itself.
func (s *Server) removeCompanion(device types.JID, query *waBinary.Node) waBinary.Node {
	result := makeResult(query)
	removal, _ := query.GetOptionalChildByTag("remove-companion-device")
	if jid, ok := removal.Attrs["jid"].(types.JID); !ok || jid != device {
		return makeQueryError(result, "400", "bad-request")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.companions, device)
	return result
}

// SignOutCompanion signs the companion out from WhatsApp's side, as a ban, a checkpoint or the phone removing the
// device does: the companion leaves its account's Linked devices, and its socket gets the stream error whatsmeow
// takes for a removed device, on which it deletes its own keys.
func (s *Server) SignOutCompanion(companion types.JID) error {
	_, transport := s.findCompanionSocket(companion)
	if transport == nil {
		return ErrNoLogin
	}
	s.mu.Lock()
	delete(s.companions, companion)
	s.mu.Unlock()
	return transport.write(waBinary.Node{Tag: "stream:error", Attrs: waBinary.Attrs{"code": "401"},
		Content: []waBinary.Node{{Tag: "conflict", Attrs: waBinary.Attrs{"type": "device_removed"}}}})
}

// PauseCompanion bans the companion's account temporarily, as WhatsApp's temporary ban does: the socket it is logged in on
// closes, and each login it tries from then on gets the connect failure whatsmeow takes for a temporary ban, which says
// the ban lasts expire. The companion stays among its account's Linked devices and keeps its keys, since a ban that
// ends gives the account back.
func (s *Server) PauseCompanion(companion types.JID, expire time.Duration) error {
	s.mu.Lock()
	open := s.findLoginLocked(companion)
	if open == nil {
		s.mu.Unlock()
		return ErrNoLogin
	}
	s.paused[companion] = expire
	open.closed = true
	s.wakeAwaitsLocked()
	s.mu.Unlock()
	s.closeSocket(open.conn)
	return nil
}

// refusePausedCompanion answers a paused companion's login as WhatsApp answers a login during a temporary ban, with how
// long the ban lasts in whole seconds.
func refusePausedCompanion(transport *noiseTransport, expire time.Duration) error {
	return transport.write(waBinary.Node{Tag: "failure", Attrs: waBinary.Attrs{
		"reason": strconv.Itoa(int(events.ConnectFailureTempBanned)),
		"code":   strconv.Itoa(int(events.TempBanSentToTooManyPeople)),
		"expire": strconv.Itoa(int(expire / time.Second))}})
}

func (s *Server) findCompanionSocket(to types.JID) (*linkedCompanion, *noiseTransport) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if open := s.findLoginLocked(to); open != nil {
		return s.companions[to], open.transport
	}
	return nil, nil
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
		if jid, _ := to.Attrs["jid"].(types.JID); to.Tag != "to" || !c.phone.isPhoneDevice(jid) {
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
