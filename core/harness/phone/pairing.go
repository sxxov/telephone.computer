package phone

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/hmac"
	"crypto/pbkdf2"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"go.mau.fi/util/random"
	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/proto/waAdv"
	"go.mau.fi/whatsmeow/proto/waCompanionReg"
	"go.mau.fi/whatsmeow/proto/waWa6"
	"go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/util/gcmutil"
	"go.mau.fi/whatsmeow/util/hkdfutil"
	"go.mau.fi/whatsmeow/util/keys"
	"google.golang.org/protobuf/proto"
)

// The pairing code's cipher and the key bundle's, as whatsmeow's pair-code.go seals and opens them, none of which it
// exports: the code's key is PBKDF2-SHA256 of the code over a salt; a sealed key is the salt, an AES-CTR IV, then the
// key; and the bundle the companion sends is a salt, an AES-GCM nonce, then the companion's and the phone's identity
// keys and the companion's randomness for the secret both sides derive.
const (
	codeIterations = 2 << 16
	keyLength      = 32
	ivLength       = 16
	nonceLength    = 12
	sealedLength   = keyLength + ivLength + keyLength
	bundleLength   = 3 * keyLength
	bundleInfo     = "link_code_pairing_key_bundle_encryption_key"
	secretInfo     = "adv_secret"
)

// qrRefs is how many references a pairing offer holds, one for each QR code the companion shows in turn, as WhatsApp's
// server offers them.
const qrRefs = 6

// refLength is how many random bytes the fake makes each pairing reference of, a QR code's and a pairing code's:
// whatsmeow only repeats a reference, so any length does.
const refLength = 16

// loginAgain is the stream error code with which WhatsApp's server ends a companion's pairing socket once the companion
// has countersigned its identity, so that it logs in again as the device it now is.
const loginAgain = "515"

// Phone is the primary phone of one account, on WhatsApp's side of the fake. It links a companion either way a phone
// does under Linked devices. By code: the companion asks for a code (companion_hello) and shows it; the owner types it
// (EnterCode), so the phone sends its ephemeral key sealed under the code; the companion answers with its key bundle
// (companion_finish). By QR code: the owner scans the code the companion shows (Scan), which holds the companion's
// identity key and the secret it pairs under. Either way the phone then signs the companion's identity
// (pair-success) and, once the companion countersigns it (pair-device-sign), the fake has it log in again. The
// companion checks everything as it would against WhatsApp: the HMAC under the secret, and the account's signature
// over its identity key.
//
// The phone is the account's device 0. It keeps its Signal identity, signed prekey and sessions in whatsmeow's store
// on a file of its own; its identity is the account's, which signs each companion's. It starts a session with each
// companion it links from the keys that companion gave the server (Linked's device, or a pairing's registration
// payload), so it can send to the companion, and it opens what the companion sends it.
type Phone struct {
	server *Server
	user   string
	lid    types.JID // the LID the companion it links gets: the account's, with the companion's device
	store  *store.Device

	mu           sync.Mutex
	appState     *appState
	transport    *noiseTransport                                    // the pairing companion's socket
	registration *waWa6.ClientPayload_DevicePairingRegistrationData // the pairing companion's keys
	refs         []string                                           // the references of the QR codes offered to it
	sealed       []byte                                             // the companion's ephemeral key, sealed under the code
	ref          []byte                                             // the pairing's reference, which the phone's answers repeat
	shared       []byte                                             // what the phone's and the companion's ephemeral keys agree on
}

// AddPhone gives the fake a phone for user's account, which links each companion that asks it to, in place of any phone
// the fake had. The companion becomes the account's device 1.
func (s *Server) AddPhone(user string) *Phone {
	return s.AddPhoneWithLID(user, types.JID{User: user + "0", Device: 1, Server: types.HiddenUserServer})
}

// AddPhoneWithLID is AddPhone, but the companion it links gets lid, the account's LID with the companion's device, and
// is that device of user's account.
func (s *Server) AddPhoneWithLID(user string, lid types.JID) *Phone {
	phone := s.makePhone(user, lid)
	s.mu.Lock()
	defer s.mu.Unlock()
	s.phone = phone
	return phone
}

// makePhone is the phone of user's account, whose companion gets lid, its store saved as the account's device 0.
func (s *Server) makePhone(user string, lid types.JID) *Phone {
	s.t.Helper()
	device := s.openContainer().NewDevice()
	s.saveLinkedDevice(device, types.NewJID(user, types.DefaultUserServer), device.IdentityKey)
	return &Phone{server: s, user: user, lid: lid, store: device}
}

func (s *Server) findPhone() *Phone {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.phone
}

// greet logs a linked device in, and offers a device with no identity yet a pairing, which the fake's phone completes.
// With no phone, such a device is refused.
func (s *Server) greet(transport *noiseTransport, payload *waWa6.ClientPayload, lid types.JID) error {
	if payload.GetDevicePairingData() == nil {
		attrs := waBinary.Attrs{"t": formatNow()}
		if !lid.IsEmpty() {
			attrs["lid"] = lid
		}
		return transport.write(waBinary.Node{Tag: "success", Attrs: attrs})
	}
	phone := s.findPhone()
	if phone == nil {
		return errors.New("a device that is not linked asked to pair: the fake has no phone to pair it")
	}
	refs := make([]waBinary.Node, qrRefs)
	phone.mu.Lock()
	phone.transport, phone.registration = transport, payload.GetDevicePairingData()
	phone.refs = make([]string, qrRefs)
	for i := range refs {
		phone.refs[i] = "2@" + base64.StdEncoding.EncodeToString(random.Bytes(refLength))
		refs[i] = waBinary.Node{Tag: "ref", Content: []byte(phone.refs[i])}
	}
	phone.mu.Unlock()
	return transport.write(waBinary.Node{Tag: "iq", Attrs: waBinary.Attrs{
		"from": types.ServerJID, "id": "pair-device", "type": "set", "xmlns": "md",
	}, Content: []waBinary.Node{{Tag: "pair-device", Content: refs}}})
}

// ReadAsked is what the companion that last asked the phone to pair told it of itself (its device properties), the full
// sync it asks for among them; nil before any companion has asked.
func (p *Phone) ReadAsked() (*waCompanionReg.DeviceProps, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.registration == nil {
		return nil, nil
	}
	props := new(waCompanionReg.DeviceProps)
	return props, proto.Unmarshal(p.registration.GetDeviceProps(), props)
}

// register answers, on transport, a companion's step of a pairing by code: companion_hello with the pairing's
// reference, and companion_finish with its result, then the pair-success that hands the companion its signed identity,
// as WhatsApp's server sends it. Any other query in the md namespace, or one with no phone to answer it, is a bad
// request.
func (p *Phone) register(transport *noiseTransport, query *waBinary.Node) error {
	result := makeResult(query)
	registration, ok := query.GetOptionalChildByTag("link_code_companion_reg")
	if p == nil || !ok {
		return transport.write(queryError(result, "400", "bad-request"))
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	switch registration.Attrs["stage"] {
	case "companion_hello":
		sealed := readChildBytes(&registration, "link_code_pairing_wrapped_companion_ephemeral_pub")
		if len(sealed) != sealedLength {
			return transport.write(queryError(result, "400", "bad-request"))
		}
		p.sealed = sealed
		p.ref = random.Bytes(refLength)
		result.Content = []waBinary.Node{{Tag: "link_code_companion_reg",
			Content: []waBinary.Node{{Tag: "link_code_pairing_ref", Content: p.ref}}}}
		return transport.write(result)
	case "companion_finish":
		success, err := p.makeSuccess(readChildBytes(&registration, "link_code_pairing_wrapped_key_bundle"))
		if err != nil {
			return transport.write(queryError(result, "400", "bad-request"))
		}
		return errors.Join(transport.write(result), transport.write(success))
	}
	return transport.write(queryError(result, "400", "bad-request"))
}

// EnterCode is the owner typing code, as the companion shows it, under Linked devices: the phone sends its ephemeral
// key, sealed under the code, to the companion that asked for it.
func (p *Phone) EnterCode(code string) error {
	code = strings.ReplaceAll(code, "-", "")
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.transport == nil || p.sealed == nil {
		return errors.New("phone: no companion has asked for a code")
	}
	opened, err := makeCodeCipher(code, p.sealed)
	if err != nil {
		return err
	}
	ephemeral := keys.NewKeyPair()
	if p.shared, err = agree(ephemeral.Priv[:], opened[keyLength+ivLength:]); err != nil {
		return err
	}
	sealed, err := makeCodeCipher(code, append(random.Bytes(keyLength+ivLength), ephemeral.Pub[:]...))
	if err != nil {
		return err
	}
	return p.transport.write(waBinary.Node{Tag: "notification", Attrs: waBinary.Attrs{
		"from": types.ServerJID, "id": "primary-hello", "type": "link_code_companion_reg", "t": formatNow(),
	}, Content: []waBinary.Node{{Tag: "link_code_companion_reg", Attrs: waBinary.Attrs{"stage": "primary_hello"},
		Content: []waBinary.Node{
			{Tag: "link_code_pairing_wrapped_primary_ephemeral_pub", Content: sealed},
			{Tag: "primary_identity_pub", Content: p.store.IdentityKey.Pub[:]},
			{Tag: "link_code_pairing_ref", Content: p.ref},
		}}}})
}

// Scan is the owner scanning qr, as the companion shows it, under Linked devices: the phone signs the identity key the
// code holds, under the secret it holds, and hands it to the companion. A code whose reference the fake did not offer
// the companion links nothing.
func (p *Phone) Scan(qr string) error {
	_, data, _ := strings.Cut(qr, "#")
	fields := strings.Split(data, ",") // the reference, the noise key, the identity key, the secret, the client type
	if len(fields) != 5 {
		return errors.New("phone: not a linking QR code")
	}
	companion, err := base64.StdEncoding.DecodeString(fields[2])
	if err != nil {
		return err
	}
	secret, err := base64.StdEncoding.DecodeString(fields[3])
	if err != nil {
		return err
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.transport == nil || !slices.Contains(p.refs, fields[0]) {
		return errors.New("phone: no companion was offered this QR code")
	}
	success, err := p.makePairSuccess(secret, companion)
	if err != nil {
		return err
	}
	return p.transport.write(success)
}

// RotateQR has WhatsApp's server tell the pairing companion to refresh its QR codes (companion_reg_refresh), as it does
// while they are shown, so that the companion pairs under a new secret, which its codes then hold.
func (p *Phone) RotateQR() error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.transport == nil {
		return errors.New("phone: no companion is pairing")
	}
	return p.transport.write(waBinary.Node{Tag: "notification", Attrs: waBinary.Attrs{
		"from": types.ServerJID, "id": "companion-reg-refresh", "type": "companion_reg_refresh", "t": formatNow(),
	}, Content: []waBinary.Node{{Tag: "pair-device-rotate-qr"}}})
}

// makeSuccess opens the companion's key bundle, derives the secret the companion derived, and makes the pair-success
// query that hands the companion its signed identity. p.mu is held.
func (p *Phone) makeSuccess(bundle []byte) (waBinary.Node, error) {
	companion, randomness, err := openBundle(p.shared, bundle)
	if err != nil {
		return waBinary.Node{}, err
	}
	identities, err := agree(p.store.IdentityKey.Priv[:], companion)
	if err != nil {
		return waBinary.Node{}, err
	}
	secret := hkdfutil.SHA256(bytes.Join([][]byte{p.shared, identities, randomness}, nil), nil, []byte(secretInfo),
		keyLength)
	return p.makePairSuccess(secret, companion)
}

// makePairSuccess is the query that hands the companion whose identity key is companion its identity, signed by the
// account and under secret, as the account's device p.lid names; and it links the companion, from the keys of its
// registration payload. p.mu is held.
func (p *Phone) makePairSuccess(secret, companion []byte) (waBinary.Node, error) {
	identity, err := signIdentity(p.store.IdentityKey, secret, companion)
	if err != nil {
		return waBinary.Node{}, err
	}
	jid := types.JID{User: p.user, Device: p.lid.Device, Server: types.DefaultUserServer}
	bundle, err := buildRegisteredBundle(p.registration, p.lid)
	if err == nil {
		err = p.link(jid, bundle)
	}
	if err != nil {
		return waBinary.Node{}, err
	}
	device := waBinary.Attrs{"jid": jid, "lid": p.lid}
	return waBinary.Node{Tag: "iq", Attrs: waBinary.Attrs{
		"from": types.ServerJID, "id": "pair-success", "type": "set", "xmlns": "md", "t": formatNow(),
	}, Content: []waBinary.Node{{Tag: "pair-success", Content: []waBinary.Node{
		{Tag: "device-identity", Content: identity},
		{Tag: "platform", Attrs: waBinary.Attrs{"name": "android"}},
		{Tag: "device", Attrs: device},
		{Tag: "biz", Attrs: waBinary.Attrs{"name": ""}},
	}}}}, nil
}

// signIdentity is the container the companion checks: the identity the phone signs over the companion's identity
// key, under an HMAC keyed with the secret both sides derive.
func signIdentity(phone *keys.KeyPair, secret, companion []byte) ([]byte, error) {
	identity, err := signAccount(phone, companion)
	if err != nil {
		return nil, err
	}
	signed, err := proto.Marshal(identity)
	if err != nil {
		return nil, err
	}
	mac := hmac.New(sha256.New, secret)
	mac.Write(signed)
	return proto.Marshal(&waAdv.ADVSignedDeviceIdentityHMAC{Details: signed, HMAC: mac.Sum(nil)})
}

// makeCodeCipher seals or opens a key under the pairing code: sealed is the salt, the IV and the key, and the result
// the same with the key XORed with the AES-CTR stream under the code's key, so sealing an opened key opens it. sealed
// is sealedLength bytes long: register holds the companion's to it.
func makeCodeCipher(code string, sealed []byte) ([]byte, error) {
	key, err := pbkdf2.Key(sha256.New, code, sealed[:keyLength], codeIterations, keyLength)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	out := bytes.Clone(sealed)
	cipher.NewCTR(block, sealed[keyLength:keyLength+ivLength]).XORKeyStream(out[keyLength+ivLength:],
		sealed[keyLength+ivLength:])
	return out, nil
}

// openBundle opens the companion's key bundle under the key both ephemeral keys agree on, and returns the companion's
// identity key and its randomness for the secret.
func openBundle(shared, bundle []byte) (companion, randomness []byte, err error) {
	if len(bundle) < keyLength+nonceLength {
		return nil, nil, errors.New("phone: a short key bundle")
	}
	key := hkdfutil.SHA256(shared, bundle[:keyLength], []byte(bundleInfo), keyLength)
	plain, err := gcmutil.Decrypt(key, bundle[keyLength:keyLength+nonceLength], bundle[keyLength+nonceLength:], nil)
	if err != nil {
		return nil, nil, err
	}
	if len(plain) != bundleLength {
		return nil, nil, errors.New("phone: a key bundle of the wrong length")
	}
	return plain[:keyLength], plain[2*keyLength:], nil
}

// agree is the X25519 secret of a private key and a peer's public one.
func agree(private, public []byte) ([]byte, error) {
	key, err := ecdh.X25519().NewPrivateKey(private)
	if err != nil {
		return nil, err
	}
	peer, err := ecdh.X25519().NewPublicKey(public)
	if err != nil {
		return nil, err
	}
	return key.ECDH(peer)
}

func readChildBytes(node *waBinary.Node, tag string) []byte {
	content, _ := node.GetChildByTag(tag).Content.([]byte)
	return content
}

// formatNow is the time a node of WhatsApp's server carries, in Unix seconds.
func formatNow() string { return strconv.FormatInt(time.Now().Unix(), 10) }
