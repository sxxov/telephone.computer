package mobile

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/hmac"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
	"go.mau.fi/libsignal/ecc"
	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/proto/waAdv"
	"go.mau.fi/whatsmeow/proto/waWa6"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/util/keys"
	"google.golang.org/protobuf/proto"
)

// fakePhone is the primary phone of one WhatsApp account, on the far side of
// fakeWhatsApp. It pairs a new companion the way a phone does when its owner
// types the pairing code under Linked devices: the companion asks for a code
// (companion_hello), the owner types it, the phone answers with its ephemeral
// key sealed under the code, the companion sends its key bundle, and the
// phone confirms with a signed device identity (pair-success), after which
// the server asks the companion to reconnect (stream error 515). Everything
// the companion checks is real: the HMAC under the shared ADV secret and the
// account signature over the companion's identity key.
type fakePhone struct {
	account  string
	identity *keys.KeyPair
	lid      types.JID

	mu        sync.Mutex
	transport *noiseTransport
	hello     []byte
	ref       []byte
	ephemeral *keys.KeyPair
	shared    []byte
	pairs     int
}

// linkCodeIterations is WhatsApp's PBKDF2 cost for the pairing code.
const linkCodeIterations = 2 << 16

func newFakePhone(account string) *fakePhone {
	return &fakePhone{
		account: account, identity: keys.NewKeyPair(),
		lid: types.JID{User: account + "99", Device: 1, Server: types.HiddenUserServer},
	}
}

// jid is the companion's address once paired: the account's device 1.
func (phone *fakePhone) jid() types.JID { return types.NewADJID(phone.account, 0, 1) }

// paired is how many companions the phone has confirmed.
func (phone *fakePhone) paired() int {
	phone.mu.Lock()
	defer phone.mu.Unlock()
	return phone.pairs
}

// codeCipher XORs data with the AES-CTR stream under the key derived from the
// pairing code; it seals and opens the ephemeral keys.
func codeCipher(code string, salt, iv, data []byte) ([]byte, error) {
	key, err := pbkdf2.Key(sha256.New, code, salt, linkCodeIterations, 32)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	out := make([]byte, len(data))
	cipher.NewCTR(block, iv).XORKeyStream(out, data)
	return out, nil
}

func childBytes(node *waBinary.Node, tag string) []byte {
	content, _ := node.GetChildByTag(tag).Content.([]byte)
	return content
}

// handle answers one iq of the pairing connection and reports whether it
// was one: companion_hello and companion_finish.
func (phone *fakePhone) handle(transport *noiseTransport, query *waBinary.Node) (waBinary.Node, bool) {
	registration, ok := query.GetOptionalChildByTag("link_code_companion_reg")
	if !ok {
		return waBinary.Node{}, false
	}
	result := waBinary.Node{Tag: "iq", Attrs: waBinary.Attrs{"id": query.Attrs["id"], "type": "result", "from": types.ServerJID}}
	phone.mu.Lock()
	defer phone.mu.Unlock()
	phone.transport = transport
	switch registration.Attrs["stage"] {
	case "companion_hello":
		phone.hello = childBytes(&registration, "link_code_pairing_wrapped_companion_ephemeral_pub")
		phone.ref = make([]byte, 16)
		_, _ = rand.Read(phone.ref)
		result.Content = []waBinary.Node{{Tag: "link_code_companion_reg", Content: []waBinary.Node{{Tag: "link_code_pairing_ref", Content: phone.ref}}}}
	case "companion_finish":
		bundle := childBytes(&registration, "link_code_pairing_wrapped_key_bundle")
		go phone.confirm(transport, query.Attrs["id"], bundle)
	default:
		return queryError(result, "400", "bad-request"), true
	}
	return result, true
}

// enterCode is the owner typing the code on the phone: the phone sends its
// ephemeral key, sealed under the code, to the companion.
func (phone *fakePhone) enterCode(code string) error {
	code = strings.ReplaceAll(code, "-", "")
	phone.mu.Lock()
	defer phone.mu.Unlock()
	if phone.transport == nil || len(phone.hello) != 80 {
		return errors.New("no companion has asked for a code")
	}
	companion, err := codeCipher(code, phone.hello[:32], phone.hello[32:48], phone.hello[48:80])
	if err != nil {
		return err
	}
	phone.ephemeral = keys.NewKeyPair()
	if phone.shared, err = x25519(phone.ephemeral.Priv[:], companion); err != nil {
		return err
	}
	salt, iv := make([]byte, 32), make([]byte, 16)
	_, _ = rand.Read(salt)
	_, _ = rand.Read(iv)
	sealed, err := codeCipher(code, salt, iv, phone.ephemeral.Pub[:])
	if err != nil {
		return err
	}
	wrapped := append(append(append([]byte(nil), salt...), iv...), sealed...)
	return phone.transport.write(waBinary.Node{Tag: "notification", Attrs: waBinary.Attrs{
		"from": types.ServerJID, "id": "link-code-1", "type": "link_code_companion_reg", "t": strconv.FormatInt(time.Now().Unix(), 10),
	}, Content: []waBinary.Node{{Tag: "link_code_companion_reg", Attrs: waBinary.Attrs{"stage": "primary_hello"}, Content: []waBinary.Node{
		{Tag: "link_code_pairing_wrapped_primary_ephemeral_pub", Content: wrapped},
		{Tag: "primary_identity_pub", Content: phone.identity.Pub[:]},
		{Tag: "link_code_pairing_ref", Content: phone.ref},
	}}}})
}

// confirm opens the companion's key bundle, derives the ADV secret both sides
// share and sends the signed device identity.
func (phone *fakePhone) confirm(transport *noiseTransport, requestID any, bundle []byte) {
	phone.mu.Lock()
	shared := phone.shared
	phone.mu.Unlock()
	identity, advRandom, err := phone.openBundle(shared, bundle)
	if err != nil {
		return
	}
	identityShared, err := x25519(phone.identity.Priv[:], identity)
	if err != nil {
		return
	}
	secret, err := hkdf.Key(sha256.New, concatSecrets(shared, identityShared, advRandom), nil, "adv_secret", 32)
	if err != nil {
		return
	}
	container, err := phone.signedIdentity(secret, identity)
	if err != nil {
		return
	}
	device := waBinary.Attrs{"jid": phone.jid(), "lid": phone.lid}
	if err := transport.write(waBinary.Node{Tag: "iq", Attrs: waBinary.Attrs{
		"from": types.ServerJID, "id": "pair-success-1", "type": "set", "xmlns": "md", "t": strconv.FormatInt(time.Now().Unix(), 10),
	}, Content: []waBinary.Node{{Tag: "pair-success", Content: []waBinary.Node{
		{Tag: "device-identity", Content: container},
		{Tag: "platform", Attrs: waBinary.Attrs{"name": "android"}},
		{Tag: "device", Attrs: device},
		{Tag: "biz", Attrs: waBinary.Attrs{"name": ""}},
	}}}}); err == nil {
		phone.mu.Lock()
		phone.pairs++
		phone.mu.Unlock()
	}
}

func concatSecrets(parts ...[]byte) []byte {
	var out []byte
	for _, part := range parts {
		out = append(out, part...)
	}
	return out
}

// openBundle returns the companion's identity key and the ADV randomness.
func (phone *fakePhone) openBundle(shared, bundle []byte) ([]byte, []byte, error) {
	if len(bundle) < 44 {
		return nil, nil, errors.New("short key bundle")
	}
	key, err := hkdf.Key(sha256.New, shared, bundle[:32], "link_code_pairing_key_bundle_encryption_key", 32)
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
	plain, err := gcm.Open(nil, bundle[32:44], bundle[44:], nil)
	if err != nil || len(plain) != 96 {
		return nil, nil, fmt.Errorf("key bundle unreadable: %v", err)
	}
	return plain[:32], plain[64:], nil
}

// signedIdentity is the ADV container the companion verifies: the device
// identity signed by the phone's identity key over the companion's, under an
// HMAC keyed with the ADV secret.
func (phone *fakePhone) signedIdentity(secret, companionIdentity []byte) ([]byte, error) {
	details, err := proto.Marshal(&waAdv.ADVDeviceIdentity{
		RawID: proto.Uint32(1), Timestamp: proto.Uint64(uint64(time.Now().Unix())), KeyIndex: proto.Uint32(1),
	})
	if err != nil {
		return nil, err
	}
	signature := ecc.CalculateSignature(ecc.NewDjbECPrivateKey(*phone.identity.Priv),
		concatSecrets([]byte{6, 0}, details, companionIdentity))
	signed, err := proto.Marshal(&waAdv.ADVSignedDeviceIdentity{
		Details: details, AccountSignatureKey: phone.identity.Pub[:], AccountSignature: signature[:],
	})
	if err != nil {
		return nil, err
	}
	mac := hmac.New(sha256.New, secret)
	mac.Write(signed)
	return proto.Marshal(&waAdv.ADVSignedDeviceIdentityHMAC{Details: signed, HMAC: mac.Sum(nil)})
}

// greet opens a session the way WhatsApp's server does: a device that has no
// identity yet (a pairing companion) is offered a pairing and waits for the
// phone, and a paired device is logged in.
func (server *fakeWhatsApp) greet(transport *noiseTransport, payload *waWa6.ClientPayload) error {
	server.mu.Lock()
	phone := server.phone
	server.mu.Unlock()
	if phone != nil && payload.GetDevicePairingData() != nil {
		return transport.write(waBinary.Node{Tag: "iq", Attrs: waBinary.Attrs{
			"from": types.ServerJID, "id": "pair-device-1", "type": "set", "xmlns": "md",
		}, Content: []waBinary.Node{{Tag: "pair-device", Content: []waBinary.Node{{Tag: "ref", Content: []byte("fake-pairing-ref")}}}}})
	}
	return transport.write(waBinary.Node{Tag: "success", Attrs: waBinary.Attrs{"t": strconv.FormatInt(time.Now().Unix(), 10)}})
}

// reconnectDelay is how long after a confirmed pairing the server asks the
// companion to reconnect. WhatsApp's own server takes a moment too: the
// companion dispatches the pairing success after it sends its confirmation,
// and a reconnect request that overtakes it finds the login half done.
const reconnectDelay = 250 * time.Millisecond

// reconnectLinger is how long the server keeps the pairing socket open after
// the reconnect request, so the companion reads it: closing a socket that
// still has unread data resets it, and a reset can drop what was just sent.
const reconnectLinger = 250 * time.Millisecond

// pairing answers one iq of a session. The answers to what the server sent
// need none, except the companion's confirmation, which ends the pairing
// connection with the stream error that tells it to reconnect.
func (server *fakeWhatsApp) pairing(transport *noiseTransport, node *waBinary.Node) (bool, error) {
	switch node.Attrs["type"] {
	case "result", "error":
		if _, ok := node.GetOptionalChildByTag("pair-device-sign"); ok {
			time.Sleep(reconnectDelay)
			err := transport.write(waBinary.Node{Tag: "stream:error", Attrs: waBinary.Attrs{"code": "515"}})
			time.Sleep(reconnectLinger)
			return true, err
		}
		return false, nil
	}
	server.mu.Lock()
	phone := server.phone
	server.mu.Unlock()
	if phone != nil {
		if result, ok := phone.handle(transport, node); ok {
			return false, transport.write(result)
		}
	}
	return false, transport.write(server.answer(node))
}

// setPhone gives the server a phone to pair companions with.
func (server *fakeWhatsApp) setPhone(phone *fakePhone) {
	server.mu.Lock()
	defer server.mu.Unlock()
	server.phone = phone
}

// setOffline takes the phone's network away, closing the open sockets, or
// gives it back.
func (server *fakeWhatsApp) setOffline(offline bool) {
	server.mu.Lock()
	server.offline = offline
	var open []*websocket.Conn
	if offline {
		for conn := range server.sessions {
			open = append(open, conn)
		}
	}
	server.mu.Unlock()
	for _, conn := range open {
		_ = conn.CloseNow()
	}
}

// routeWhatsApp sends every connection to a WhatsApp host to the server, for
// every client created after it: whatsmeow copies the default transport when
// it makes a client, and the pairing flow makes its client itself. Other
// hosts dial as before. The returned function restores the transport.
func (server *fakeWhatsApp) routeWhatsApp() func() {
	transport, ok := http.DefaultTransport.(*http.Transport)
	if !ok {
		panic("default HTTP transport is not an *http.Transport")
	}
	dial, tlsConfig := transport.DialContext, transport.TLSClientConfig
	roots := x509.NewCertPool()
	roots.AddCert(server.server.Certificate())
	address := server.server.Listener.Addr().String()
	var dialer net.Dialer
	transport.DialContext = func(ctx context.Context, network, target string) (net.Conn, error) {
		host, _, _ := net.SplitHostPort(target)
		if strings.HasSuffix(host, ".whatsapp.net") || strings.HasSuffix(host, ".whatsapp.com") {
			return dialer.DialContext(ctx, network, address)
		}
		if dial != nil {
			return dial(ctx, network, target)
		}
		return dialer.DialContext(ctx, network, target)
	}
	// httptest's certificate names example.com.
	transport.TLSClientConfig = &tls.Config{RootCAs: roots, ServerName: "example.com"}
	return func() { transport.DialContext, transport.TLSClientConfig = dial, tlsConfig }
}
