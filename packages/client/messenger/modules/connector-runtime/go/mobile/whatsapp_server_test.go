package mobile

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/hkdf"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
	"go.mau.fi/libsignal/ecc"
	"go.mau.fi/whatsmeow"
	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/proto/waCert"
	"go.mau.fi/whatsmeow/proto/waWa6"
	"go.mau.fi/whatsmeow/socket"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/util/keys"
	"google.golang.org/protobuf/proto"
)

// fakeWhatsApp stands in for WhatsApp's servers so that mautrix-whatsapp and
// whatsmeow run their own code against it: the Noise handshake, with a
// certificate chain under a test root key (whatsmeow.WACertPubKey is swapped
// while it runs), the login success, answers to the info queries for media
// hosts, profile pictures and devices, a media host that keeps uploads and
// serves them back, and an ack for each message a send puts on the socket.
// Every user has no devices, so a sent message carries no ciphertext: the test
// reads what was sent from the device's retry store (see sentMessage). Every
// WhatsApp host reaches it through transport().
type fakeWhatsApp struct {
	server                     *httptest.Server
	ctx                        context.Context
	root, intermediate, static *keys.KeyPair

	mu       sync.Mutex
	files    map[string][]byte
	pictures map[string]fakePicture
	uploads  int
	// downloads counts the media files the media host served.
	downloads int
	// acked counts the message nodes the server acknowledged.
	acked int
	// limited is how many of the next messages the server refuses with
	// error 429, WhatsApp's rate limit; presences lists the type of each
	// presence node and chatStates counts typing nodes the client sent.
	limited    int
	presences  []string
	chatStates int
	// phone pairs companions by pairing code (whatsapp_phone_test.go); with
	// none, every connection is a logged-in device.
	phone *fakePhone
	// offline refuses new sockets and closes the open ones: the phone's side
	// of the network gone.
	offline  bool
	sessions map[*websocket.Conn]struct{}
	// iqs keeps every info query the client sent, in order (queriesIn), and
	// groupError, when not empty, is the error code the next group query gets.
	iqs        []waBinary.Node
	groupError string
	// receipts keeps every receipt node the client sent, in order (readReceipts).
	receipts []waBinary.Node
	// gone lists media paths the host no longer has: it answers them 410, as it
	// does an expired blob, and goneHits counts the requests it refused.
	gone     map[string]bool
	goneHits int
	// resends lists the id of each history chunk the client asked the phone to
	// send again (a server-error receipt).
	resends []string
}

type fakePicture struct {
	id, path string
}

// fakeMediaHost is the media host the server names; the transport sends
// every host to the server.
const fakeMediaHost = "mmg.whatsapp.net"

func startFakeWhatsApp(t *testing.T) *fakeWhatsApp {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	server := &fakeWhatsApp{ctx: ctx, root: keys.NewKeyPair(), intermediate: keys.NewKeyPair(), static: keys.NewKeyPair(),
		files: map[string][]byte{}, pictures: map[string]fakePicture{}, sessions: map[*websocket.Conn]struct{}{}}
	previous := whatsmeow.WACertPubKey
	whatsmeow.WACertPubKey = *server.root.Pub
	server.server = httptest.NewTLSServer(http.HandlerFunc(server.serveHTTP))
	t.Cleanup(func() {
		cancel()
		server.server.Close()
		whatsmeow.WACertPubKey = previous
	})
	return server
}

// transport reaches the server for every WhatsApp host: the chat socket and
// the media host.
func (server *fakeWhatsApp) transport() *http.Transport {
	roots := x509.NewCertPool()
	roots.AddCert(server.server.Certificate())
	address := server.server.Listener.Addr().String()
	var dialer net.Dialer
	return &http.Transport{
		DialContext: func(ctx context.Context, network, _ string) (net.Conn, error) {
			return dialer.DialContext(ctx, network, address)
		},
		// httptest's certificate names example.com.
		TLSClientConfig: &tls.Config{RootCAs: roots, ServerName: "example.com"},
	}
}

// setPicture makes data the profile picture of jid, with the picture id.
func (server *fakeWhatsApp) setPicture(jid types.JID, id string, data []byte) {
	server.mu.Lock()
	defer server.mu.Unlock()
	path := "/v/t61.24694-24/picture-" + id
	server.files[path] = data
	// whatsmeow appends its own query to a direct path, which has one.
	server.pictures[jid.ToNonAD().String()] = fakePicture{id: id, path: path + "?ccb=11-4"}
}

// sends is how many messages the server has acknowledged.
func (server *fakeWhatsApp) sends() int {
	server.mu.Lock()
	defer server.mu.Unlock()
	return server.acked
}

// rateLimitNext has the server refuse the next count messages with 429.
func (server *fakeWhatsApp) rateLimitNext(count int) {
	server.mu.Lock()
	defer server.mu.Unlock()
	server.limited = count
}

// quiet reports that the client sent no presence and no typing node.
func (server *fakeWhatsApp) quiet() (bool, []string, int) {
	server.mu.Lock()
	defer server.mu.Unlock()
	return len(server.presences) == 0 && server.chatStates == 0, append([]string(nil), server.presences...), server.chatStates
}

// uploaded is how many files the media host has kept.
func (server *fakeWhatsApp) uploaded() int {
	server.mu.Lock()
	defer server.mu.Unlock()
	return server.uploads
}

// expire has the media host refuse the path from now on, as WhatsApp does a
// history blob it no longer keeps.
func (server *fakeWhatsApp) expire(path string) {
	server.mu.Lock()
	defer server.mu.Unlock()
	if server.gone == nil {
		server.gone = map[string]bool{}
	}
	server.gone[path] = true
}

// resent lists the chunks the client asked the phone to send again.
func (server *fakeWhatsApp) resent() []string {
	server.mu.Lock()
	defer server.mu.Unlock()
	return append([]string(nil), server.resends...)
}

// refused is how many requests the media host has refused as gone.
func (server *fakeWhatsApp) refused() int {
	server.mu.Lock()
	defer server.mu.Unlock()
	return server.goneHits
}

// served is how many media files the media host has served.
func (server *fakeWhatsApp) served() int {
	server.mu.Lock()
	defer server.mu.Unlock()
	return server.downloads
}

func (server *fakeWhatsApp) serveHTTP(writer http.ResponseWriter, request *http.Request) {
	switch {
	case request.URL.Path == "/ws/chat":
		server.mu.Lock()
		offline := server.offline
		server.mu.Unlock()
		if offline {
			http.Error(writer, "offline", http.StatusServiceUnavailable)
			return
		}
		conn, err := websocket.Accept(writer, request, &websocket.AcceptOptions{InsecureSkipVerify: true})
		if err != nil {
			return
		}
		conn.SetReadLimit(1 << 24)
		server.mu.Lock()
		server.sessions[conn] = struct{}{}
		server.mu.Unlock()
		_ = server.session(conn)
		server.mu.Lock()
		delete(server.sessions, conn)
		server.mu.Unlock()
		_ = conn.CloseNow()
	case request.Method == http.MethodPost && strings.HasPrefix(request.URL.Path, "/mms/"):
		server.upload(writer, request)
	default:
		server.mu.Lock()
		data, ok := server.files[request.URL.Path]
		if server.gone[request.URL.Path] {
			server.goneHits++
			server.mu.Unlock()
			http.Error(writer, "gone", http.StatusGone)
			return
		}
		if ok {
			server.downloads++
		}
		server.mu.Unlock()
		if !ok {
			http.NotFound(writer, request)
			return
		}
		_, _ = writer.Write(data)
	}
}

// upload keeps an encrypted upload and answers where whatsmeow downloads it.
func (server *fakeWhatsApp) upload(writer http.ResponseWriter, request *http.Request) {
	data, err := io.ReadAll(request.Body)
	if err != nil {
		http.Error(writer, err.Error(), http.StatusBadRequest)
		return
	}
	server.mu.Lock()
	server.uploads++
	path := fmt.Sprintf("/v/t62.7118-24/upload-%d", server.uploads)
	server.files[path] = data
	server.mu.Unlock()
	directPath := path + "?ccb=11-4"
	_ = json.NewEncoder(writer).Encode(map[string]string{"url": "https://" + fakeMediaHost + directPath, "direct_path": directPath})
}

// session runs one chat socket: the handshake, the login success, then an
// answer to each info query until the client leaves.
func (server *fakeWhatsApp) session(conn *websocket.Conn) error {
	frames := &frameConn{conn: conn, ctx: server.ctx}
	send, receive, payload, err := server.handshake(frames)
	if err != nil {
		return err
	}
	transport := &noiseTransport{frames: frames, send: send, receive: receive}
	if err := server.greet(transport, payload); err != nil {
		return err
	}
	for {
		node, err := transport.read()
		if err != nil {
			return err
		}
		switch node.Tag {
		case "iq":
			server.mu.Lock()
			server.iqs = append(server.iqs, *node)
			server.mu.Unlock()
			if done, err := server.pairing(transport, node); err != nil || done {
				return err
			}
		case "presence":
			server.mu.Lock()
			server.presences = append(server.presences, fmt.Sprint(node.Attrs["type"]))
			server.mu.Unlock()
		case "chatstate":
			server.mu.Lock()
			server.chatStates++
			server.mu.Unlock()
		case "receipt":
			server.mu.Lock()
			if node.Attrs["type"] == "server-error" {
				server.resends = append(server.resends, fmt.Sprint(node.Attrs["id"]))
			} else {
				server.receipts = append(server.receipts, *node)
			}
			server.mu.Unlock()
		case "message":
			server.mu.Lock()
			server.acked++
			refuse := server.limited > 0
			if refuse {
				server.limited--
			}
			server.mu.Unlock()
			ack := waBinary.Node{Tag: "ack", Attrs: waBinary.Attrs{"class": "message", "id": node.Attrs["id"], "t": strconv.FormatInt(time.Now().Unix(), 10)}}
			if refuse {
				ack.Attrs["error"] = "429"
			}
			if err := transport.write(ack); err != nil {
				return err
			}
		}
	}
}

// handshake runs the server side of WhatsApp's Noise XX handshake and
// returns the keys that encrypt what it sends and decrypt what it receives.
func (server *fakeWhatsApp) handshake(frames *frameConn) (cipher.AEAD, cipher.AEAD, *waWa6.ClientPayload, error) {
	var hello waWa6.HandshakeMessage
	if err := frames.readProto(&hello); err != nil {
		return nil, nil, nil, err
	}
	clientEphemeral := hello.GetClientHello().GetEphemeral()
	if len(clientEphemeral) != 32 || !frames.sawHeader {
		return nil, nil, nil, errors.New("malformed client hello")
	}
	state, err := newNoiseState(socket.WAConnHeader)
	if err != nil {
		return nil, nil, nil, err
	}
	ephemeral := keys.NewKeyPair()
	state.authenticate(clientEphemeral)
	state.authenticate(ephemeral.Pub[:])
	staticCipher, certificateCipher, err := state.serverHello(ephemeral, server.static, clientEphemeral, server.certificate())
	if err != nil {
		return nil, nil, nil, err
	}
	err = frames.writeProto(&waWa6.HandshakeMessage{ServerHello: &waWa6.HandshakeMessage_ServerHello{
		Ephemeral: ephemeral.Pub[:], Static: staticCipher, Payload: certificateCipher,
	}})
	if err != nil {
		return nil, nil, nil, err
	}
	var finish waWa6.HandshakeMessage
	if err := frames.readProto(&finish); err != nil {
		return nil, nil, nil, err
	}
	clientStatic, err := state.decrypt(finish.GetClientFinish().GetStatic())
	if err != nil || len(clientStatic) != 32 {
		return nil, nil, nil, errors.Join(errors.New("client static key unreadable"), err)
	}
	if err := state.mix(ephemeral.Priv[:], clientStatic); err != nil {
		return nil, nil, nil, err
	}
	payloadBytes, err := state.decrypt(finish.GetClientFinish().GetPayload())
	if err != nil {
		return nil, nil, nil, err
	}
	var payload waWa6.ClientPayload
	if err := proto.Unmarshal(payloadBytes, &payload); err != nil {
		return nil, nil, nil, err
	}
	send, receive, err := state.split()
	return send, receive, &payload, err
}

// certificate is the chain the client checks: an intermediate signed by the
// test root, and a leaf naming the server's static key.
func (server *fakeWhatsApp) certificate() []byte {
	now := time.Now()
	details := func(serial, issuer uint32, key *[32]byte) []byte {
		encoded, _ := proto.Marshal(&waCert.CertChain_NoiseCertificate_Details{
			Serial: proto.Uint32(serial), IssuerSerial: proto.Uint32(issuer), Key: key[:],
			NotBefore: proto.Uint64(uint64(now.Add(-time.Hour).Unix())), NotAfter: proto.Uint64(uint64(now.Add(time.Hour).Unix())),
		})
		return encoded
	}
	sign := func(signer *keys.KeyPair, message []byte) []byte {
		signature := ecc.CalculateSignature(ecc.NewDjbECPrivateKey(*signer.Priv), message)
		return signature[:]
	}
	intermediate := details(1, whatsmeow.WACertIssuerSerial, server.intermediate.Pub)
	leaf := details(2, 1, server.static.Pub)
	chain, _ := proto.Marshal(&waCert.CertChain{
		Intermediate: &waCert.CertChain_NoiseCertificate{Details: intermediate, Signature: sign(server.root, intermediate)},
		Leaf:         &waCert.CertChain_NoiseCertificate{Details: leaf, Signature: sign(server.intermediate, leaf)},
	})
	return chain
}

// answer answers one info query: media hosts, prekey counts, profile
// pictures, and an empty result or "not implemented" for the rest.
func (server *fakeWhatsApp) answer(query *waBinary.Node) waBinary.Node {
	result := waBinary.Node{Tag: "iq", Attrs: waBinary.Attrs{"id": query.Attrs["id"], "type": "result", "from": types.ServerJID}}
	switch query.Attrs["xmlns"] {
	case "w:m":
		result.Content = []waBinary.Node{{Tag: "media_conn", Attrs: waBinary.Attrs{"auth": "fake-auth", "ttl": "3600", "auth_ttl": "3600", "max_buckets": "1"},
			Content: []waBinary.Node{{Tag: "host", Attrs: waBinary.Attrs{"hostname": fakeMediaHost}}}}}
	case "encrypt":
		if query.Attrs["type"] == "get" {
			result.Content = []waBinary.Node{{Tag: "count", Attrs: waBinary.Attrs{"value": "50"}}}
		}
	case "usync":
		return usyncAnswer(query, result)
	case "w:g2":
		return server.groupAnswer(query, result)
	case "w:sync:app:state":
		return appStateAnswer(query, result)
	case "passive", "w:p":
	case "w:profile:picture":
		return server.pictureAnswer(query, result)
	default:
		return queryError(result, "501", "feature-not-implemented")
	}
	return result
}

// queriesIn is the info queries of one namespace the client has sent.
func (server *fakeWhatsApp) queriesIn(namespace string) []waBinary.Node {
	server.mu.Lock()
	defer server.mu.Unlock()
	var found []waBinary.Node
	for _, query := range server.iqs {
		if query.Attrs["xmlns"] == namespace {
			found = append(found, query)
		}
	}
	return found
}

// readReceipts is the receipt nodes the client has sent, as `type to participant ids`: the ids of the first message and
// of the list items, in order.
func (server *fakeWhatsApp) readReceipts() []string {
	server.mu.Lock()
	defer server.mu.Unlock()
	var found []string
	for _, node := range server.receipts {
		line := fmt.Sprint(node.Attrs["type"], " ", node.Attrs["to"], " ", node.Attrs["participant"], " ", node.Attrs["id"])
		for _, child := range node.GetChildren() {
			for _, item := range child.GetChildren() {
				line += fmt.Sprint(" ", item.Attrs["id"])
			}
		}
		found = append(found, line)
	}
	return found
}

// refuseGroupQuery has the server answer the next group query with an error.
func (server *fakeWhatsApp) refuseGroupQuery(code string) {
	server.mu.Lock()
	defer server.mu.Unlock()
	server.groupError = code
}

// groupAnswer answers a group query: an invite link, and leaving a group.
func (server *fakeWhatsApp) groupAnswer(query *waBinary.Node, result waBinary.Node) waBinary.Node {
	server.mu.Lock()
	refused := server.groupError
	server.groupError = ""
	server.mu.Unlock()
	if refused != "" {
		return queryError(result, refused, "not-authorized")
	}
	children := query.GetChildren()
	if len(children) == 0 {
		return queryError(result, "400", "bad-request")
	}
	switch children[0].Tag {
	case "invite":
		result.Content = []waBinary.Node{{Tag: "invite", Attrs: waBinary.Attrs{"code": "FakeInviteCode123"}}}
	case "leave":
		result.Content = []waBinary.Node{{Tag: "leave", Content: children[0].GetChildren()}}
	default:
		return queryError(result, "501", "feature-not-implemented")
	}
	return result
}

// appStateAnswer takes an app state patch, or answers a sync of it with nothing
// new: the collection it was asked for, with no patches.
func appStateAnswer(query *waBinary.Node, result waBinary.Node) waBinary.Node {
	collection, ok := query.GetOptionalChildByTag("sync", "collection")
	if !ok {
		return queryError(result, "400", "bad-request")
	}
	result.Content = []waBinary.Node{{Tag: "sync", Content: []waBinary.Node{{Tag: "collection",
		Attrs: waBinary.Attrs{"name": collection.Attrs["name"], "version": "1"}}}}}
	return result
}

// usyncAnswer lists every user the query names with no devices.
func usyncAnswer(query *waBinary.Node, result waBinary.Node) waBinary.Node {
	users := []waBinary.Node{}
	if usync, ok := query.GetOptionalChildByTag("usync", "list"); ok {
		for _, user := range usync.GetChildren() {
			users = append(users, waBinary.Node{Tag: "user", Attrs: waBinary.Attrs{"jid": user.Attrs["jid"]},
				Content: []waBinary.Node{{Tag: "devices", Content: []waBinary.Node{{Tag: "device-list"}}}}})
		}
	}
	result.Content = []waBinary.Node{{Tag: "usync", Content: []waBinary.Node{{Tag: "list", Content: users}}}}
	return result
}

func (server *fakeWhatsApp) pictureAnswer(query *waBinary.Node, result waBinary.Node) waBinary.Node {
	target, _ := query.Attrs["target"].(types.JID)
	server.mu.Lock()
	picture, ok := server.pictures[target.ToNonAD().String()]
	server.mu.Unlock()
	if !ok {
		return queryError(result, "404", "item-not-found")
	}
	result.Content = []waBinary.Node{{Tag: "picture", Attrs: waBinary.Attrs{
		"id": picture.id, "type": "image", "url": "https://" + fakeMediaHost + picture.path, "direct_path": picture.path,
	}}}
	return result
}

func queryError(result waBinary.Node, code, text string) waBinary.Node {
	result.Attrs["type"] = "error"
	result.Content = []waBinary.Node{{Tag: "error", Attrs: waBinary.Attrs{"code": code, "text": text}}}
	return result
}

// frameConn reads and writes WhatsApp's frames on the socket: a 3-byte
// length before each, and the client's connection header before its first.
type frameConn struct {
	conn      *websocket.Conn
	ctx       context.Context
	sawHeader bool
	pending   []byte
}

func (frames *frameConn) read() ([]byte, error) {
	for {
		if len(frames.pending) >= 3 {
			length := int(frames.pending[0])<<16 | int(frames.pending[1])<<8 | int(frames.pending[2])
			if len(frames.pending) >= 3+length {
				frame := frames.pending[3 : 3+length]
				frames.pending = frames.pending[3+length:]
				return frame, nil
			}
		}
		_, data, err := frames.conn.Read(frames.ctx)
		if err != nil {
			return nil, err
		}
		if !frames.sawHeader {
			if len(data) < len(socket.WAConnHeader) || string(data[:len(socket.WAConnHeader)]) != string(socket.WAConnHeader) {
				return nil, errors.New("missing WhatsApp connection header")
			}
			frames.sawHeader, data = true, data[len(socket.WAConnHeader):]
		}
		frames.pending = append(frames.pending, data...)
	}
}

func (frames *frameConn) write(frame []byte) error {
	whole := append([]byte{byte(len(frame) >> 16), byte(len(frame) >> 8), byte(len(frame))}, frame...)
	return frames.conn.Write(frames.ctx, websocket.MessageBinary, whole)
}

func (frames *frameConn) readProto(message proto.Message) error {
	frame, err := frames.read()
	if err != nil {
		return err
	}
	return proto.Unmarshal(frame, message)
}

func (frames *frameConn) writeProto(message proto.Message) error {
	encoded, err := proto.Marshal(message)
	if err != nil {
		return err
	}
	return frames.write(encoded)
}

// noiseTransport carries binary XML nodes in AES-GCM frames, each direction
// with its own key and counter.
type noiseTransport struct {
	frames                  *frameConn
	send, receive           cipher.AEAD
	sendCount, receiveCount uint32
	// writes are serialised: the session and a fake phone both write.
	writeMu sync.Mutex
}

func (transport *noiseTransport) read() (*waBinary.Node, error) {
	frame, err := transport.frames.read()
	if err != nil {
		return nil, err
	}
	plain, err := transport.receive.Open(nil, noiseIV(transport.receiveCount), frame, nil)
	transport.receiveCount++
	if err != nil {
		return nil, err
	}
	unpacked, err := waBinary.Unpack(plain)
	if err != nil {
		return nil, err
	}
	return waBinary.Unmarshal(unpacked)
}

func (transport *noiseTransport) write(node waBinary.Node) error {
	transport.writeMu.Lock()
	defer transport.writeMu.Unlock()
	encoded, err := waBinary.Marshal(node)
	if err != nil {
		return err
	}
	sealed := transport.send.Seal(nil, noiseIV(transport.sendCount), encoded, nil)
	transport.sendCount++
	return transport.frames.write(sealed)
}

func noiseIV(count uint32) []byte {
	iv := make([]byte, 12)
	binary.BigEndian.PutUint32(iv[8:], count)
	return iv
}

// noiseState is the symmetric state of the handshake, as whatsmeow's
// socket.NoiseHandshake keeps it on the client side.
type noiseState struct {
	hash, salt []byte
	key        cipher.AEAD
	counter    uint32
}

func newNoiseState(header []byte) (*noiseState, error) {
	pattern := []byte(socket.NoiseStartPattern)
	key, err := gcmKey(pattern)
	if err != nil {
		return nil, err
	}
	state := &noiseState{hash: pattern, salt: pattern, key: key}
	state.authenticate(header)
	return state, nil
}

func (state *noiseState) authenticate(data []byte) {
	sum := sha256.Sum256(append(append([]byte(nil), state.hash...), data...))
	state.hash = sum[:]
}

func (state *noiseState) encrypt(plain []byte) []byte {
	sealed := state.key.Seal(nil, noiseIV(state.counter), plain, state.hash)
	state.counter++
	state.authenticate(sealed)
	return sealed
}

func (state *noiseState) decrypt(sealed []byte) ([]byte, error) {
	plain, err := state.key.Open(nil, noiseIV(state.counter), sealed, state.hash)
	state.counter++
	if err == nil {
		state.authenticate(sealed)
	}
	return plain, err
}

// serverHello encrypts the server's static key and certificate, mixing in
// the shared secrets the client mixes in the same order.
func (state *noiseState) serverHello(ephemeral, static *keys.KeyPair, clientEphemeral, certificate []byte) ([]byte, []byte, error) {
	if err := state.mix(ephemeral.Priv[:], clientEphemeral); err != nil {
		return nil, nil, err
	}
	staticCipher := state.encrypt(static.Pub[:])
	if err := state.mix(static.Priv[:], clientEphemeral); err != nil {
		return nil, nil, err
	}
	return staticCipher, state.encrypt(certificate), nil
}

func (state *noiseState) mix(private, public []byte) error {
	secret, err := x25519(private, public)
	if err != nil {
		return err
	}
	write, read, err := expandKeys(state.salt, secret)
	if err != nil {
		return err
	}
	state.salt, state.counter = write, 0
	state.key, err = gcmKey(read)
	return err
}

// split gives the transport keys: the client writes with the first and
// reads with the second, so the server sends with the second.
func (state *noiseState) split() (cipher.AEAD, cipher.AEAD, error) {
	write, read, err := expandKeys(state.salt, nil)
	if err != nil {
		return nil, nil, err
	}
	send, err := gcmKey(read)
	if err != nil {
		return nil, nil, err
	}
	receive, err := gcmKey(write)
	return send, receive, err
}

func expandKeys(salt, secret []byte) ([]byte, []byte, error) {
	keys, err := hkdf.Key(sha256.New, secret, salt, "", 64)
	if err != nil {
		return nil, nil, err
	}
	return keys[:32], keys[32:], nil
}

func x25519(private, public []byte) ([]byte, error) {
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

func gcmKey(key []byte) (cipher.AEAD, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}
