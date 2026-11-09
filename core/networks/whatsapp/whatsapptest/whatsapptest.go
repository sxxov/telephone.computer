// Package whatsapptest is a fake of WhatsApp's servers that whatsmeow, and mautrix-whatsapp above it, run their own
// code against (RFC 9.2, step 5): the Noise handshake under a certificate chain, the login, answers to the info
// queries a session sends, an ack for each message, and a media host that keeps uploads and serves them back. It runs
// on httptest's in-memory network, so a test runs it inside a synctest bubble, where a keepalive's 30 s pass at once.
// Its controls take the network away (SetOffline) and leave a socket open but silent (Silence), the half-open socket
// whatsmeow must give up on, so a test covers connect, half-open and reconnect paths. It has no phone yet: it pairs
// no device (Linked's are linked already) and holds nothing back for an offline sync.
//
// whatsmeow checks the chain against whatsmeow.WACertPubKey, a package variable. The first New of a process sets it,
// once, to the public half of the process's one test root key, so no test swaps it under another's handshake. A client
// reaches the fake through the HTTP clients Linked gives it, for its socket and its media alike: whatsmeow's
// socket.URL is a constant, so the URL stays WhatsApp's. Only tests import this package: a process that imports it
// trusts the test root, and no release build does.
//
// A client that breaks the protocol fails the test the fake was made in; a socket that closes does not.
package whatsapptest

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	_ "github.com/mattn/go-sqlite3" // the "sqlite3" driver a linked device's store opens
	"go.mau.fi/libsignal/logger"
	"go.mau.fi/whatsmeow"
	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/proto/waAdv"
	"go.mau.fi/whatsmeow/proto/waWa6"
	"go.mau.fi/whatsmeow/socket"
	"go.mau.fi/whatsmeow/store/sqlstore"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/util/keys"
	waLog "go.mau.fi/whatsmeow/util/log"
	"google.golang.org/protobuf/proto"
)

// MediaHost is the media host the fake names in its answers: a name no resolver knows, which only the fake's HTTP
// client reaches.
const MediaHost = "mmg.whatsapp.invalid"

// What the fake answers a client asking for its media hosts: how long it may keep the hosts and their auth, longer
// than any case runs, so it asks once; and one upload bucket, as one host keeps every upload.
const (
	mediaHostsTTL = time.Hour
	mediaAuthTTL  = time.Hour
	mediaBuckets  = 1
)

// root is the process's one test root key, which signs every fake's certificate chain.
var root = keys.NewKeyPair()

// setUp sets, once for the rest of the process, what whatsmeow and libsignal read from package variables: whatsmeow
// trusts the test root, and libsignal logs to quiet. libsignal asks its user to set its logger before first use
// (logger.Setup); unset, it sets its default on first use, unguarded, which races between parallel tests.
var setUp sync.Once

// quiet is libsignal's logger in a process that runs the fake: it drops every line.
type quiet struct{}

func (quiet) Debug(string, string)   {}
func (quiet) Info(string, string)    {}
func (quiet) Warning(string, string) {}
func (quiet) Error(string, string)   {}
func (quiet) Configure(string)       {}

// Server is one fake of WhatsApp's servers: its chat socket and its media host.
type Server struct {
	t                    testing.TB
	http                 *httptest.Server
	ctx                  context.Context
	intermediate, static *keys.KeyPair
	chatPath             string // socket.URL's path, where the fake serves the chat socket

	mu       sync.Mutex
	sessions map[*session]struct{}
	offline  bool
	files    map[string][]byte
	gone     map[string]bool
	uploads  int
	running  sync.WaitGroup
}

// session is one open chat socket.
type session struct {
	conn   *websocket.Conn
	silent atomic.Bool
}

// New starts a fake WhatsApp for t, on t's in-memory network, and closes it, and every socket open to it, when t ends.
func New(t testing.TB) *Server {
	t.Helper()
	chat, err := url.Parse(socket.URL)
	if err != nil {
		t.Fatalf("whatsapptest: whatsmeow's socket.URL: %v", err)
	}
	setUp.Do(func() {
		whatsmeow.WACertPubKey = *root.Pub
		var logs logger.Loggable = quiet{}
		logger.Setup(&logs)
	})
	ctx, cancel := context.WithCancel(context.Background())
	s := &Server{t: t, ctx: ctx, intermediate: keys.NewKeyPair(), static: keys.NewKeyPair(), chatPath: chat.Path,
		sessions: map[*session]struct{}{}, files: map[string][]byte{}, gone: map[string]bool{}}
	s.http = httptest.NewTestServer(t, http.HandlerFunc(s.serveHTTP))
	t.Cleanup(func() {
		s.SetOffline(true)
		cancel()
		s.running.Wait()
	})
	return s
}

// Linked is a whatsmeow client of a companion device that user's phone linked: it logs in on connecting, and reaches
// the fake for its socket and its media. Its device is stored as pairing leaves it, in whatsmeow's own store on a
// SQLite file in the test's temporary folder. It is disconnected when the test ends, before the fake closes.
func (s *Server) Linked(user string) *whatsmeow.Client {
	s.t.Helper()
	container, err := sqlstore.New(s.ctx, "sqlite3", "file:"+filepath.Join(s.t.TempDir(), "device.sqlite")+
		"?_foreign_keys=on", waLog.Noop)
	if err != nil {
		s.t.Fatalf("whatsapptest: %v", err)
	}
	s.t.Cleanup(func() {
		if err := container.Close(); err != nil {
			s.t.Errorf("whatsapptest: %v", err)
		}
	})
	device := container.NewDevice()
	jid := types.NewADJID(user, 0, 1)
	device.ID = &jid
	if device.Account, err = linkedBy(keys.NewKeyPair(), device.IdentityKey); err == nil {
		err = container.PutDevice(s.ctx, device)
	}
	if err != nil {
		s.t.Fatalf("whatsapptest: %v", err)
	}
	client := whatsmeow.NewClient(device, waLog.Noop)
	client.SetWebsocketHTTPClient(s.http.Client())
	client.SetPreLoginHTTPClient(s.http.Client())
	client.SetMediaHTTPClient(s.http.Client())
	s.t.Cleanup(client.Disconnect)
	return client
}

// linkedBy is the identity a phone signs for a companion device it links, as pairing leaves it in the device's
// store: the device's details, signed by the phone's identity key, then countersigned by the device's (whatsmeow's
// pair.go checks the one and makes the other).
func linkedBy(phone, device *keys.KeyPair) (*waAdv.ADVSignedDeviceIdentity, error) {
	details, err := proto.Marshal(&waAdv.ADVDeviceIdentity{
		RawID: proto.Uint32(1), Timestamp: proto.Uint64(uint64(time.Now().Unix())), KeyIndex: proto.Uint32(1),
	})
	if err != nil {
		return nil, err
	}
	return &waAdv.ADVSignedDeviceIdentity{
		Details:             details,
		AccountSignatureKey: phone.Pub[:],
		AccountSignature:    sign(phone, whatsmeow.AdvAccountSignaturePrefix, details, device.Pub[:]),
		DeviceSignature:     sign(device, whatsmeow.AdvDeviceSignaturePrefix, details, device.Pub[:], phone.Pub[:]),
	}, nil
}

// SetOffline takes WhatsApp's side of the network away: it closes every open socket and refuses new ones until it is
// given back.
func (s *Server) SetOffline(offline bool) {
	s.mu.Lock()
	s.offline = offline
	s.mu.Unlock()
	if offline {
		s.closeSessions()
	}
}

// Silence leaves every open socket open but silent: the fake reads what the client sends and answers nothing, not
// even a keepalive. A socket opened afterwards answers.
func (s *Server) Silence() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for open := range s.sessions {
		open.silent.Store(true)
	}
}

// Expire has the media host refuse the file at directPath from now on, as WhatsApp does a blob it no longer keeps.
func (s *Server) Expire(directPath string) {
	path, _, _ := strings.Cut(directPath, "?")
	s.mu.Lock()
	defer s.mu.Unlock()
	s.gone[path] = true
}

func (s *Server) closeSessions() {
	s.mu.Lock()
	open := make([]*session, 0, len(s.sessions))
	for each := range s.sessions {
		open = append(open, each)
	}
	s.mu.Unlock()
	for _, each := range open {
		s.closeSocket(each.conn)
	}
}

// closeSocket closes conn, which the client may have closed first, or dropped: then the socket closes all the same,
// though the alert that announces its close has no peer left to write to, a write's error.
func (s *Server) closeSocket(conn *websocket.Conn) {
	err := conn.CloseNow()
	var alert *net.OpError
	if err != nil && !errors.Is(err, net.ErrClosed) && (!errors.As(err, &alert) || alert.Op != "write") {
		s.t.Errorf("whatsapptest: closing a socket: %v", err)
	}
}

func (s *Server) serveHTTP(writer http.ResponseWriter, request *http.Request) {
	switch {
	case request.URL.Path == s.chatPath:
		s.serveSocket(writer, request)
	case request.Method == http.MethodPost && strings.HasPrefix(request.URL.Path, "/mms/"):
		s.upload(writer, request)
	default:
		s.download(writer, request)
	}
}

// serveSocket runs one chat socket, unless the network is away.
func (s *Server) serveSocket(writer http.ResponseWriter, request *http.Request) {
	s.mu.Lock()
	offline := s.offline
	if !offline {
		s.running.Add(1)
	}
	s.mu.Unlock()
	if offline {
		http.Error(writer, "offline", http.StatusServiceUnavailable)
		return
	}
	defer s.running.Done()
	conn, err := websocket.Accept(writer, request, nil)
	if err != nil {
		s.t.Errorf("whatsapptest: %v", err)
		return
	}
	conn.SetReadLimit(socket.FrameMaxSize)
	open := &session{conn: conn}
	s.mu.Lock()
	s.sessions[open] = struct{}{}
	s.mu.Unlock()
	err = s.session(open)
	s.mu.Lock()
	delete(s.sessions, open)
	s.mu.Unlock()
	if !errors.As(err, new(closed)) {
		s.t.Errorf("whatsapptest: the client broke the protocol: %v", err)
	}
	s.closeSocket(conn)
}

// session runs one chat socket: the handshake, the login, then an answer to each node until the client leaves.
func (s *Server) session(open *session) error {
	frames := &frameConn{conn: open.conn, ctx: s.ctx}
	send, receive, payload, err := s.handshake(frames)
	if err != nil {
		return err
	}
	transport := &noiseTransport{frames: frames, send: send, receive: receive}
	if err := s.greet(transport, payload); err != nil {
		return err
	}
	for {
		node, err := transport.read()
		if err != nil {
			return err
		}
		if open.silent.Load() {
			continue
		}
		var answer *waBinary.Node
		switch node.Tag {
		case "iq":
			if node.Attrs["type"] == "get" || node.Attrs["type"] == "set" {
				answer = ptr(s.answer(node))
			}
		case "message":
			answer = &waBinary.Node{Tag: "ack", Attrs: waBinary.Attrs{
				"class": "message", "id": node.Attrs["id"], "t": strconv.FormatInt(time.Now().Unix(), 10),
			}}
		}
		if answer != nil {
			if err := transport.write(*answer); err != nil {
				return err
			}
		}
	}
}

func ptr(node waBinary.Node) *waBinary.Node { return &node }

// greet logs a linked device in. A device with no identity yet, which would need the phone to pair it, is refused.
func (s *Server) greet(transport *noiseTransport, payload *waWa6.ClientPayload) error {
	if payload.GetDevicePairingData() != nil {
		return errors.New("a device that is not linked asked to pair: the fake has no phone to pair it")
	}
	return transport.write(waBinary.Node{Tag: "success", Attrs: waBinary.Attrs{"t": strconv.FormatInt(time.Now().Unix(), 10)}})
}

// answer answers one info query: the media hosts, the prekey count, each user's devices (none), an app state
// collection with nothing new, a keepalive or passive mode with an empty result, and anything else as not
// implemented, as WhatsApp answers a query it does not know.
func (s *Server) answer(query *waBinary.Node) waBinary.Node {
	result := waBinary.Node{Tag: "iq", Attrs: waBinary.Attrs{"id": query.Attrs["id"], "type": "result", "from": types.ServerJID}}
	switch query.Attrs["xmlns"] {
	case "w:m":
		result.Content = []waBinary.Node{{Tag: "media_conn",
			Attrs: waBinary.Attrs{"auth": "whatsapptest", "ttl": strconv.Itoa(int(mediaHostsTTL.Seconds())),
				"auth_ttl": strconv.Itoa(int(mediaAuthTTL.Seconds())), "max_buckets": strconv.Itoa(mediaBuckets)},
			Content: []waBinary.Node{{Tag: "host", Attrs: waBinary.Attrs{"hostname": MediaHost}}}}}
	case "encrypt":
		if query.Attrs["type"] == "get" { // a full batch on the server, so the client uploads none
			count := waBinary.Attrs{"value": strconv.Itoa(whatsmeow.WantedPreKeyCount)}
			result.Content = []waBinary.Node{{Tag: "count", Attrs: count}}
		}
	case "usync":
		users := []waBinary.Node{}
		if list, ok := query.GetOptionalChildByTag("usync", "list"); ok {
			for _, user := range list.GetChildren() {
				users = append(users, waBinary.Node{Tag: "user", Attrs: waBinary.Attrs{"jid": user.Attrs["jid"]},
					Content: []waBinary.Node{{Tag: "devices", Content: []waBinary.Node{{Tag: "device-list"}}}}})
			}
		}
		result.Content = []waBinary.Node{{Tag: "usync", Content: []waBinary.Node{{Tag: "list", Content: users}}}}
	case "w:sync:app:state":
		collection, ok := query.GetOptionalChildByTag("sync", "collection")
		if !ok {
			return queryError(result, "400", "bad-request")
		}
		result.Content = []waBinary.Node{{Tag: "sync", Content: []waBinary.Node{{Tag: "collection",
			Attrs: waBinary.Attrs{"name": collection.Attrs["name"], "version": "1"}}}}}
	case "passive", "w:p":
	default:
		return queryError(result, "501", "feature-not-implemented")
	}
	return result
}

func queryError(result waBinary.Node, code, text string) waBinary.Node {
	result.Attrs["type"] = "error"
	result.Content = []waBinary.Node{{Tag: "error", Attrs: waBinary.Attrs{"code": code, "text": text}}}
	return result
}

// upload keeps an encrypted upload, and answers where whatsmeow downloads it from.
func (s *Server) upload(writer http.ResponseWriter, request *http.Request) {
	data, err := io.ReadAll(request.Body)
	if err != nil {
		http.Error(writer, err.Error(), http.StatusBadRequest)
		return
	}
	s.mu.Lock()
	s.uploads++
	path := fmt.Sprintf("/v/t62.7118-24/upload-%d", s.uploads)
	s.files[path] = data
	s.mu.Unlock()
	directPath := path + "?ccb=11-4"
	answer := map[string]string{"url": "https://" + MediaHost + directPath, "direct_path": directPath}
	if err := json.NewEncoder(writer).Encode(answer); err != nil {
		s.t.Errorf("whatsapptest: %v", err)
	}
}

// download serves a kept file, a refused one as gone (410), and any other as not found.
func (s *Server) download(writer http.ResponseWriter, request *http.Request) {
	s.mu.Lock()
	data, kept := s.files[request.URL.Path]
	gone := s.gone[request.URL.Path]
	s.mu.Unlock()
	switch {
	case gone:
		http.Error(writer, "gone", http.StatusGone)
	case !kept:
		http.NotFound(writer, request)
	default:
		if _, err := writer.Write(data); err != nil {
			s.t.Errorf("whatsapptest: %v", err)
		}
	}
}
