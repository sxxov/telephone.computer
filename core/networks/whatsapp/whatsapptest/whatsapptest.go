// Package whatsapptest is a fake of WhatsApp's servers that whatsmeow, and mautrix-whatsapp above it, run their own
// code against (RFC 9.2, step 5): the Noise handshake under a certificate chain, the login, answers to the info
// queries a session sends, an ack for each message, and a media host that keeps uploads and serves them back. It runs
// on httptest's in-memory network, so a test runs it inside a synctest bubble, where a keepalive's 30 s pass at once.
// Its controls take the network away (SetOffline) and leave a socket open but silent (Silence), the half-open socket
// whatsmeow must give up on, so a test covers connect, half-open and reconnect paths. Its Phone pairs a companion by
// pairing code; Linked's are linked already. It holds nothing back for an offline sync.
//
// whatsmeow checks the chain against whatsmeow.WACertPubKey, a package variable. The first New of a process sets it,
// once, to the public half of the process's one test root key, so no test swaps it under another's handshake. A client
// reaches the fake through the HTTP clients Linked gives it, for its socket and its media alike: whatsmeow's
// socket.URL is a constant, so the URL stays WhatsApp's. A bridge reaches it through Settings, which its Matrix side
// gives bridgev2, for those and for web.whatsapp.com's page that names the web client's version. Only tests import
// this package: a process that imports it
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
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	_ "github.com/mattn/go-sqlite3" // the "sqlite3" driver a device's store opens
	"go.mau.fi/whatsmeow"
	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/socket"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/util/keys"

	"telephone.computer/core/networks/whatsapp/libsignallog"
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
// trusts the test root, and libsignal logs through the core's route to a logger that drops every line. libsignal asks
// its user to set its logger before first use; unset, it sets its default on first use, unguarded, which races between
// parallel tests.
var setUp sync.Once

// Server is one fake of WhatsApp's servers: its chat socket and its media host.
type Server struct {
	t                    testing.TB
	http                 *httptest.Server
	ctx                  context.Context
	intermediate, static *keys.KeyPair
	chatPath             string // socket.URL's path, where the fake serves the chat socket
	webHost              string // socket.Origin's host, where the fake serves the web client's page

	mu         sync.Mutex
	sessions   map[*session]struct{}
	companions map[types.JID]*linkedCompanion
	phone      *Phone // the phone that pairs a companion asking to, or nil
	offline    bool
	files      map[string][]byte
	gone       map[string]bool
	sent       map[string]time.Time // when the fake says the client's message of each id was sent (AnswerSend)
	prekeys    map[types.JID]int    // how many prekeys each device has uploaded
	uploads    int
	visits     int // how many times a client fetched the web client's page
	running    sync.WaitGroup
}

// session is one open chat socket.
type session struct {
	conn   *websocket.Conn
	silent atomic.Bool

	jid       types.JID       // the linked companion on this socket, guarded by Server.mu
	transport *noiseTransport // set with jid after the handshake
}

// New starts a fake WhatsApp for t, on t's in-memory network, and closes it, and every socket open to it, when t ends.
func New(t testing.TB) *Server {
	t.Helper()
	chat, err := url.Parse(socket.URL)
	if err != nil {
		t.Fatalf("whatsapptest: whatsmeow's socket.URL: %v", err)
	}
	web, err := url.Parse(socket.Origin)
	if err != nil {
		t.Fatalf("whatsapptest: whatsmeow's socket.Origin: %v", err)
	}
	setUp.Do(func() {
		whatsmeow.WACertPubKey = *root.Pub
		libsignallog.Setup(slog.New(slog.DiscardHandler))
	})
	ctx, cancel := context.WithCancel(context.Background())
	s := &Server{t: t, ctx: ctx, intermediate: keys.NewKeyPair(), static: keys.NewKeyPair(), chatPath: chat.Path,
		webHost: web.Host, sessions: map[*session]struct{}{}, companions: map[types.JID]*linkedCompanion{},
		files: map[string][]byte{}, gone: map[string]bool{}, sent: map[string]time.Time{},
		prekeys: map[types.JID]int{}}
	s.http = httptest.NewTestServer(t, http.HandlerFunc(s.serveHTTP))
	t.Cleanup(func() {
		s.SetOffline(true)
		cancel()
		s.running.Wait()
	})
	return s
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
	case request.Method == http.MethodGet && request.Host == s.webHost && request.URL.Path == "/":
		s.serveWeb(writer)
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
	jid := types.NewJID(strconv.FormatUint(payload.GetUsername(), 10), types.DefaultUserServer)
	jid.Device = uint16(payload.GetDevice())
	var lid types.JID
	s.mu.Lock()
	if companion := s.companions[jid]; companion != nil {
		open.jid, open.transport = jid, transport
		lid = companion.lid
	}
	s.mu.Unlock()
	if err := s.greet(transport, payload, lid); err != nil {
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
			switch node.Attrs["type"] {
			case "get", "set":
				if node.Attrs["xmlns"] == "md" {
					if err := s.phoneOf().register(transport, node); err != nil {
						return err
					}
					continue
				}
				answer = new(s.answer(jid, node))
				if _, active := node.GetOptionalChildByTag("active"); active && node.Attrs["xmlns"] == "passive" {
					// The offline sync, here of nothing, goes before the answer. Either order works: a client that
					// disconnects on Connected, which the answer brings, drops a frame still in flight
					// (TestAFrameStillInFlightAsItsSocketClosesIsDropped).
					sync := waBinary.Node{Tag: "ib", Content: []waBinary.Node{
						{Tag: "offline", Attrs: waBinary.Attrs{"count": "0"}}}}
					if err := transport.write(sync); err != nil {
						return err
					}
				}
			case "result":
				if _, signed := node.GetOptionalChildByTag("pair-device-sign"); signed {
					answer = &waBinary.Node{Tag: "stream:error", Attrs: waBinary.Attrs{"code": loginAgain}}
				}
			}
		case "message":
			answer = &waBinary.Node{Tag: "ack", Attrs: waBinary.Attrs{
				"class": "message", "id": node.Attrs["id"], "t": s.sentAt(fmt.Sprint(node.Attrs["id"])),
			}}
		}
		if answer != nil {
			if err := transport.write(*answer); err != nil {
				return err
			}
		}
	}
}

// answer answers one info query from device: the media hosts, its prekeys (an upload, kept count of, and the count),
// each user's devices (none), an app state collection with nothing new, a profile picture as not set, a keepalive or
// passive mode with an empty result, and anything else as not implemented, as WhatsApp answers a query it does not
// know.
func (s *Server) answer(device types.JID, query *waBinary.Node) waBinary.Node {
	result := resultOf(query)
	switch query.Attrs["xmlns"] {
	case "w:m":
		result.Content = []waBinary.Node{{Tag: "media_conn",
			Attrs: waBinary.Attrs{"auth": "whatsapptest", "ttl": strconv.Itoa(int(mediaHostsTTL.Seconds())),
				"auth_ttl": strconv.Itoa(int(mediaAuthTTL.Seconds())), "max_buckets": strconv.Itoa(mediaBuckets)},
			Content: []waBinary.Node{{Tag: "host", Attrs: waBinary.Attrs{"hostname": MediaHost}}}}}
	case "encrypt":
		s.mu.Lock()
		defer s.mu.Unlock()
		if upload, ok := query.GetOptionalChildByTag("list"); ok && query.Attrs["type"] == "set" {
			s.prekeys[device] += len(upload.GetChildren())
		} else if _, ok := query.GetOptionalChildByTag("count"); ok {
			count := waBinary.Attrs{"value": strconv.Itoa(s.prekeys[device])}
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
	case "w:profile:picture": // as for an account that set none
		return queryError(result, "404", "item-not-found")
	case "passive", "w:p":
	default:
		return queryError(result, "501", "feature-not-implemented")
	}
	return result
}

// resultOf is the empty result of query, from WhatsApp's server.
func resultOf(query *waBinary.Node) waBinary.Node {
	return waBinary.Node{Tag: "iq",
		Attrs: waBinary.Attrs{"id": query.Attrs["id"], "type": "result", "from": types.ServerJID}}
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
