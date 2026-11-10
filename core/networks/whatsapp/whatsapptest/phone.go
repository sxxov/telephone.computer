package whatsapptest

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/hkdf"
	"crypto/hmac"
	"crypto/pbkdf2"
	"crypto/sha256"
	"errors"
	"strconv"
	"strings"
	"sync"
	"time"

	"go.mau.fi/util/random"
	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/proto/waAdv"
	"go.mau.fi/whatsmeow/proto/waWa6"
	"go.mau.fi/whatsmeow/types"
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

// loginAgain is the stream error code with which WhatsApp's server ends a companion's pairing socket once the companion
// has countersigned its identity, so that it logs in again as the device it now is.
const loginAgain = "515"

// Phone is the primary phone of one account, on WhatsApp's side of the fake. It links a companion the way a phone
// does when its owner types the pairing code under Linked devices: the companion asks for a code (companion_hello)
// and shows it; the owner types it (EnterCode), so the phone sends its ephemeral key sealed under the code; the
// companion answers with its key bundle (companion_finish); the phone signs the companion's identity (pair-success)
// and, once the companion countersigns it (pair-device-sign), the fake has it log in again. The companion checks
// everything as it would against WhatsApp: the HMAC under the secret both sides derive, and the account's signature
// over its identity key.
type Phone struct {
	user     string
	identity *keys.KeyPair

	mu        sync.Mutex
	transport *noiseTransport // the pairing companion's socket
	sealed    []byte          // the companion's ephemeral key, sealed under the code
	ref       []byte          // the pairing's reference, which the phone's answers repeat
	shared    []byte          // what the phone's and the companion's ephemeral keys agree on
}

// Phone gives the fake a phone for user's account, which links each companion that asks it to, in place of any phone
// the fake had. The companion becomes the account's device 1.
func (s *Server) Phone(user string) *Phone {
	phone := &Phone{user: user, identity: keys.NewKeyPair()}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.phone = phone
	return phone
}

func (s *Server) phoneOf() *Phone {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.phone
}

// greet logs a linked device in, and offers a device with no identity yet a pairing, which the fake's phone completes.
// With no phone, such a device is refused.
func (s *Server) greet(transport *noiseTransport, payload *waWa6.ClientPayload) error {
	if payload.GetDevicePairingData() == nil {
		return transport.write(waBinary.Node{Tag: "success", Attrs: waBinary.Attrs{"t": now()}})
	}
	phone := s.phoneOf()
	if phone == nil {
		return errors.New("a device that is not linked asked to pair: the fake has no phone to pair it")
	}
	phone.mu.Lock()
	phone.transport = transport
	phone.mu.Unlock()
	return transport.write(waBinary.Node{Tag: "iq", Attrs: waBinary.Attrs{
		"from": types.ServerJID, "id": "pair-device", "type": "set", "xmlns": "md",
	}, Content: []waBinary.Node{{Tag: "pair-device", Content: []waBinary.Node{{Tag: "ref",
		Content: random.Bytes(keyLength)}}}}})
}

// register answers, on transport, a companion's step of a pairing by code: companion_hello with the pairing's
// reference, and companion_finish with its result, then the pair-success that hands the companion its signed identity,
// as WhatsApp's server sends it. Any other query in the md namespace, or one with no phone to answer it, is a bad
// request.
func (p *Phone) register(transport *noiseTransport, query *waBinary.Node) error {
	result := resultOf(query)
	registration, ok := query.GetOptionalChildByTag("link_code_companion_reg")
	if p == nil || !ok {
		return transport.write(queryError(result, "400", "bad-request"))
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	switch registration.Attrs["stage"] {
	case "companion_hello":
		p.sealed = childBytes(&registration, "link_code_pairing_wrapped_companion_ephemeral_pub")
		p.ref = random.Bytes(ivLength)
		result.Content = []waBinary.Node{{Tag: "link_code_companion_reg",
			Content: []waBinary.Node{{Tag: "link_code_pairing_ref", Content: p.ref}}}}
		return transport.write(result)
	case "companion_finish":
		success, err := p.success(childBytes(&registration, "link_code_pairing_wrapped_key_bundle"))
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
	if p.transport == nil || len(p.sealed) != sealedLength {
		return errors.New("whatsapptest: no companion has asked for a code")
	}
	opened, err := codeCipher(code, p.sealed)
	if err != nil {
		return err
	}
	ephemeral := keys.NewKeyPair()
	if p.shared, err = agree(ephemeral.Priv[:], opened[keyLength+ivLength:]); err != nil {
		return err
	}
	sealed, err := codeCipher(code, append(random.Bytes(keyLength+ivLength), ephemeral.Pub[:]...))
	if err != nil {
		return err
	}
	return p.transport.write(waBinary.Node{Tag: "notification", Attrs: waBinary.Attrs{
		"from": types.ServerJID, "id": "primary-hello", "type": "link_code_companion_reg", "t": now(),
	}, Content: []waBinary.Node{{Tag: "link_code_companion_reg", Attrs: waBinary.Attrs{"stage": "primary_hello"},
		Content: []waBinary.Node{
			{Tag: "link_code_pairing_wrapped_primary_ephemeral_pub", Content: sealed},
			{Tag: "primary_identity_pub", Content: p.identity.Pub[:]},
			{Tag: "link_code_pairing_ref", Content: p.ref},
		}}}})
}

// success opens the companion's key bundle, derives the secret the companion derived, and makes the pair-success
// query that hands the companion its signed identity, as the account's device 1. p.mu is held.
func (p *Phone) success(bundle []byte) (waBinary.Node, error) {
	companion, randomness, err := openBundle(p.shared, bundle)
	if err != nil {
		return waBinary.Node{}, err
	}
	identities, err := agree(p.identity.Priv[:], companion)
	if err != nil {
		return waBinary.Node{}, err
	}
	secret, err := hkdf.Key(sha256.New, bytes.Join([][]byte{p.shared, identities, randomness}, nil), nil, secretInfo,
		keyLength)
	if err != nil {
		return waBinary.Node{}, err
	}
	identity, err := signedIdentity(p.identity, secret, companion)
	if err != nil {
		return waBinary.Node{}, err
	}
	device := waBinary.Attrs{"jid": types.NewADJID(p.user, 0, 1),
		"lid": types.JID{User: p.user + "0", Device: 1, Server: types.HiddenUserServer}}
	return waBinary.Node{Tag: "iq", Attrs: waBinary.Attrs{
		"from": types.ServerJID, "id": "pair-success", "type": "set", "xmlns": "md", "t": now(),
	}, Content: []waBinary.Node{{Tag: "pair-success", Content: []waBinary.Node{
		{Tag: "device-identity", Content: identity},
		{Tag: "platform", Attrs: waBinary.Attrs{"name": "android"}},
		{Tag: "device", Attrs: device},
		{Tag: "biz", Attrs: waBinary.Attrs{"name": ""}},
	}}}}, nil
}

// signedIdentity is the container the companion checks: the identity the phone signs over the companion's identity
// key, under an HMAC keyed with the secret both sides derive.
func signedIdentity(phone *keys.KeyPair, secret, companion []byte) ([]byte, error) {
	identity, err := accountSigned(phone, companion)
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

// codeCipher seals or opens a key under the pairing code: sealed is the salt, the IV and the key, and the result the
// same with the key XORed with the AES-CTR stream under the code's key, so sealing an opened key opens it.
func codeCipher(code string, sealed []byte) ([]byte, error) {
	if len(sealed) != sealedLength {
		return nil, errors.New("whatsapptest: a sealed key of the wrong length")
	}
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
		return nil, nil, errors.New("whatsapptest: a short key bundle")
	}
	key, err := hkdf.Key(sha256.New, shared, bundle[:keyLength], bundleInfo, keyLength)
	if err != nil {
		return nil, nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, nil, err
	}
	plain, err := gcm.Open(nil, bundle[keyLength:keyLength+nonceLength], bundle[keyLength+nonceLength:], nil)
	if err != nil {
		return nil, nil, err
	}
	if len(plain) != bundleLength {
		return nil, nil, errors.New("whatsapptest: a key bundle of the wrong length")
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

func childBytes(node *waBinary.Node, tag string) []byte {
	content, _ := node.GetChildByTag(tag).Content.([]byte)
	return content
}

// now is the time a node of WhatsApp's server carries, in Unix seconds.
func now() string { return strconv.FormatInt(time.Now().Unix(), 10) }
