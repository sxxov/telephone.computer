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
	"strings"

	"go.mau.fi/util/random"
	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/proto/waAdv"
	"go.mau.fi/whatsmeow/proto/waCompanionReg"
	"go.mau.fi/whatsmeow/proto/waWa6"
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
	codeIterations   = 2 << 16
	pairingKeyLength = 32
	ivLength         = 16
	nonceLength      = 12
	sealedLength     = pairingKeyLength + ivLength + pairingKeyLength
	bundleLength     = 3 * pairingKeyLength
	bundleInfo       = "link_code_pairing_key_bundle_encryption_key"
	secretInfo       = "adv_secret"
)

// qrRefs is how many references a pairing offer holds, one for each QR code the companion shows in turn, as WhatsApp's
// server offers them.
const qrRefs = 6

// refLength is how many random bytes the fake makes each pairing reference of, a QR code's and a pairing code's:
// whatsmeow only repeats a reference, so any length does.
const refLength = 16

// pairingLoginAgain is the stream error code with which WhatsApp's server ends a companion's pairing socket once the
// companion has countersigned its identity, so that it logs in again as the device it now is.
const pairingLoginAgain = "515"

// The handshake gives this socket its registration before the companion supplies an account number.
type pairingOffer struct {
	transport    *noiseTransport
	registration *waWa6.ClientPayload_DevicePairingRegistrationData
	refs         []string
}

type codePairing struct {
	*pairingOffer
	sealed []byte
	ref    []byte
	shared []byte
}

// greetPairing offers an unlinked device a pairing before it knows which phone will answer it.
func (s *Server) greetPairing(transport *noiseTransport, payload *waWa6.ClientPayload, lid types.JID) (*pairingOffer, error) {
	if payload.GetDevicePairingData() == nil {
		attrs := waBinary.Attrs{"t": formatNow()}
		if !lid.IsEmpty() {
			attrs["lid"] = lid
		}
		return nil, transport.write(waBinary.Node{Tag: "success", Attrs: attrs})
	}
	s.mu.Lock()
	count := len(s.phones)
	var phone *Phone
	if count == 1 {
		for _, candidate := range s.phones {
			phone = candidate
		}
	}
	s.mu.Unlock()
	if count == 0 {
		return nil, errors.New("a device that is not linked asked to pair: the fake has no phone to pair it")
	}
	offer := &pairingOffer{transport: transport, registration: payload.GetDevicePairingData(), refs: make([]string, qrRefs)}
	refs := make([]waBinary.Node, qrRefs)
	for i := range refs {
		offer.refs[i] = "2@" + base64.StdEncoding.EncodeToString(random.Bytes(refLength))
		refs[i] = waBinary.Node{Tag: "ref", Content: []byte(offer.refs[i])}
	}
	// The QR controls have one handset to choose from when the companion hasn't supplied a number.
	if phone != nil {
		phone.mu.Lock()
		phone.qr = offer
		phone.mu.Unlock()
	}
	return offer, transport.write(waBinary.Node{Tag: "iq", Attrs: waBinary.Attrs{
		"from": types.ServerJID, "id": "pair-device", "type": "set", "xmlns": "md",
	}, Content: []waBinary.Node{{Tag: "pair-device", Content: refs}}})
}

// ReadPairingRequest reads the most recent code request's device properties, including its full-sync choice.
// A handset with only a QR offer reads that offer's properties instead.
func (p *Phone) ReadPairingRequest() (*waCompanionReg.DeviceProps, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	offer := p.qr
	if p.code != nil {
		offer = p.code.pairingOffer
	}
	if offer == nil {
		return nil, nil
	}
	props := new(waCompanionReg.DeviceProps)
	return props, proto.Unmarshal(offer.registration.GetDeviceProps(), props)
}

// registerPairing routes companion_hello by account and accepts companion_finish from the same socket and reference.
func (s *Server) registerPairing(transport *noiseTransport, offer *pairingOffer, query *waBinary.Node) error {
	result := makeResult(query)
	registration, ok := query.GetOptionalChildByTag("link_code_companion_reg")
	if !ok || offer == nil {
		return transport.write(makeQueryError(result, "400", "bad-request"))
	}
	jid, _ := registration.Attrs["jid"].(types.JID)
	s.mu.Lock()
	p := s.phones[jid]
	s.mu.Unlock()
	if p == nil {
		return transport.write(makeQueryError(result, "400", "bad-request"))
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	switch registration.Attrs["stage"] {
	case "companion_hello":
		sealed := readChildBytes(&registration, "link_code_pairing_wrapped_companion_ephemeral_pub")
		if len(sealed) != sealedLength {
			return transport.write(makeQueryError(result, "400", "bad-request"))
		}
		p.code = &codePairing{pairingOffer: offer, sealed: sealed, ref: random.Bytes(refLength)}
		result.Content = []waBinary.Node{{Tag: "link_code_companion_reg",
			Content: []waBinary.Node{{Tag: "link_code_pairing_ref", Content: p.code.ref}}}}
		return transport.write(result)
	case "companion_finish":
		code := p.code
		if code == nil || code.pairingOffer != offer || code.shared == nil ||
			!bytes.Equal(code.ref, readChildBytes(&registration, "link_code_pairing_ref")) {
			return transport.write(makeQueryError(result, "400", "bad-request"))
		}
		success, err := p.makeSuccessFromBundle(code, readChildBytes(&registration, "link_code_pairing_wrapped_key_bundle"))
		if err != nil {
			return transport.write(makeQueryError(result, "400", "bad-request"))
		}
		code.sealed, code.ref, code.shared = nil, nil, nil
		return errors.Join(transport.write(result), transport.write(success))
	}
	return transport.write(makeQueryError(result, "400", "bad-request"))
}

// EnterPairingCode is the owner typing code, as the companion shows it, under Linked devices: the phone sends its
// ephemeral key, sealed under the code, to the companion that asked for it.
func (p *Phone) EnterPairingCode(code string) error {
	code = strings.ReplaceAll(code, "-", "")
	p.mu.Lock()
	defer p.mu.Unlock()
	pairing := p.code
	if pairing == nil || pairing.sealed == nil {
		return errors.New("phone: no companion has asked for a code")
	}
	opened, err := makeCodeCipher(code, pairing.sealed)
	if err != nil {
		return err
	}
	ephemeral := keys.NewKeyPair()
	if pairing.shared, err = agreePairingSecret(ephemeral.Priv[:], opened[pairingKeyLength+ivLength:]); err != nil {
		return err
	}
	sealed, err := makeCodeCipher(code, append(random.Bytes(pairingKeyLength+ivLength), ephemeral.Pub[:]...))
	if err != nil {
		return err
	}
	return pairing.transport.write(waBinary.Node{Tag: "notification", Attrs: waBinary.Attrs{
		"from": types.ServerJID, "id": "primary-hello", "type": "link_code_companion_reg", "t": formatNow(),
	}, Content: []waBinary.Node{{Tag: "link_code_companion_reg", Attrs: waBinary.Attrs{"stage": "primary_hello"},
		Content: []waBinary.Node{
			{Tag: "link_code_pairing_wrapped_primary_ephemeral_pub", Content: sealed},
			{Tag: "primary_identity_pub", Content: p.store.IdentityKey.Pub[:]},
			{Tag: "link_code_pairing_ref", Content: pairing.ref},
		}}}})
}

// ScanPairingQR is the owner scanning qr, as the companion shows it, under Linked devices: the phone signs the identity
// key the code holds, under the secret it holds, and hands it to the companion. A code whose reference the fake did not
// offer the companion links nothing.
func (p *Phone) ScanPairingQR(qr string) error {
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
	if p.qr == nil || !slices.Contains(p.qr.refs, fields[0]) {
		return errors.New("phone: no companion was offered this QR code")
	}
	success, err := p.makePairSuccess(p.qr.registration, secret, companion)
	if err != nil {
		return err
	}
	return p.qr.transport.write(success)
}

// RotatePairingQR has WhatsApp's server tell the pairing companion to refresh its QR codes (companion_reg_refresh), as
// it does while they are shown, so that the companion pairs under a new secret, which its codes then hold.
func (p *Phone) RotatePairingQR() error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.qr == nil {
		return errors.New("phone: no companion is pairing")
	}
	return p.qr.transport.write(waBinary.Node{Tag: "notification", Attrs: waBinary.Attrs{
		"from": types.ServerJID, "id": "companion-reg-refresh", "type": "companion_reg_refresh", "t": formatNow(),
	}, Content: []waBinary.Node{{Tag: "pair-device-rotate-qr"}}})
}

// makeSuccessFromBundle opens the companion's key bundle, derives the secret the companion derived, and makes the
// pair-success query that hands the companion its signed identity. p.mu is held.
func (p *Phone) makeSuccessFromBundle(code *codePairing, bundle []byte) (waBinary.Node, error) {
	companion, randomness, err := openBundle(code.shared, bundle)
	if err != nil {
		return waBinary.Node{}, err
	}
	identities, err := agreePairingSecret(p.store.IdentityKey.Priv[:], companion)
	if err != nil {
		return waBinary.Node{}, err
	}
	secret := hkdfutil.SHA256(bytes.Join([][]byte{code.shared, identities, randomness}, nil), nil, []byte(secretInfo),
		pairingKeyLength)
	return p.makePairSuccess(code.registration, secret, companion)
}

// makePairSuccess is the query that hands the companion whose identity key is companion its identity, signed by the
// account and under secret, as the account's device p.lid names; and it links the companion, from the keys of its
// registration payload. p.mu is held.
func (p *Phone) makePairSuccess(registration *waWa6.ClientPayload_DevicePairingRegistrationData,
	secret, companion []byte,
) (waBinary.Node, error) {
	identity, err := signIdentity(p.store.IdentityKey, secret, companion)
	if err != nil {
		return waBinary.Node{}, err
	}
	bundle, err := buildRegisteredCompanionBundle(registration, p.lid)
	if err == nil {
		err = p.linkCompanion(p.FindCompanion(), bundle)
	}
	if err != nil {
		return waBinary.Node{}, err
	}
	device := waBinary.Attrs{"jid": p.FindCompanion(), "lid": p.lid}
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
	identity, err := signDeviceAccount(phone, companion)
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
	key, err := pbkdf2.Key(sha256.New, code, sealed[:pairingKeyLength], codeIterations, pairingKeyLength)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	out := bytes.Clone(sealed)
	cipher.NewCTR(block, sealed[pairingKeyLength:pairingKeyLength+ivLength]).XORKeyStream(out[pairingKeyLength+ivLength:],
		sealed[pairingKeyLength+ivLength:])
	return out, nil
}

// openBundle opens the companion's key bundle under the key both ephemeral keys agree on, and returns the companion's
// identity key and its randomness for the secret.
func openBundle(shared, bundle []byte) (companion, randomness []byte, err error) {
	if len(bundle) < pairingKeyLength+nonceLength {
		return nil, nil, errors.New("phone: a short key bundle")
	}
	key := hkdfutil.SHA256(shared, bundle[:pairingKeyLength], []byte(bundleInfo), pairingKeyLength)
	nonce, sealed := bundle[pairingKeyLength:pairingKeyLength+nonceLength], bundle[pairingKeyLength+nonceLength:]
	plain, err := gcmutil.Decrypt(key, nonce, sealed, nil)
	if err != nil {
		return nil, nil, err
	}
	if len(plain) != bundleLength {
		return nil, nil, errors.New("phone: a key bundle of the wrong length")
	}
	return plain[:pairingKeyLength], plain[2*pairingKeyLength:], nil
}

// agreePairingSecret is the X25519 secret of a private key and a peer's public one.
func agreePairingSecret(private, public []byte) ([]byte, error) {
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
