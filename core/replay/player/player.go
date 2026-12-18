// Package player plays WhatsApp's servers to whatsmeow, and mautrix-whatsapp above it, which run their own code
// against it (RFC 9.2, steps 4 and 5): the Noise handshake under a certificate chain, the login, answers to the info
// queries a session sends, an ack for each message, and a media host that keeps uploads and the phone's history blobs,
// serves them back and deletes them on request. It runs on a network of its own, in-memory pipes, so a test runs
// it inside a synctest bubble, where a keepalive's 30 s pass at once, and an app build reaches no other server. Its
// controls take the network away (SetOffline) and leave a socket open but silent (Silence), the half-open socket
// whatsmeow must give up on, so a test covers connect, half-open and reconnect paths. Its Phone pairs a companion by
// pairing code; Linked's are linked already; a companion that logs out leaves the account's Linked devices
// (ListCompanions). It holds nothing back for an offline sync.
//
// whatsmeow checks the chain against whatsmeow.WACertPubKey, a package variable. The first New of a process sets it,
// once, to the public half of the process's one test root key, so no test swaps it under another's handshake. A client
// reaches the player through the HTTP clients Linked gives it, for its socket and its media alike: whatsmeow's
// socket.URL is a constant, so the URL stays WhatsApp's. A bridge reaches it through Settings, which its Matrix side
// gives bridgev2, for those and for web.whatsapp.com's page that names the web client's version. Only tests and the
// replay build import this package: a process that imports it trusts the test root, and no release build does.
//
// A client that breaks the protocol is reported to the Reporter the player was made with, and its socket closes; a
// socket that closes is not reported.
package player

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
	_ "github.com/mattn/go-sqlite3" // the "sqlite3" driver a device's store opens
	"github.com/rs/zerolog"
	"go.mau.fi/libsignal/ecc"
	"go.mau.fi/whatsmeow"
	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/socket"
	"go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/util/keys"

	"telephone.computer/core/networks/whatsapp/libsignal"
)

// MediaHost is the media host the player names in its answers: a name no resolver knows, which only the player's HTTP
// client reaches.
const MediaHost = "mmg.whatsapp.invalid"

// What the player answers a client asking for its media hosts: how long it may keep the hosts and their auth, longer
// than any case runs, so it asks once; and one upload bucket, as one host keeps every upload.
const (
	mediaHostsTTL = time.Hour
	mediaAuthTTL  = time.Hour
	mediaBuckets  = 1
)

// root is the process's one test root key, which signs every player's certificate chain.
var root = keys.NewKeyPair()

// setUp sets, once for the rest of the process, what whatsmeow and libsignal read from package variables: whatsmeow
// trusts the test root, and libsignal logs through the core's route to a logger that drops every line. libsignal asks
// its user to set its logger before first use; unset, it sets its default on first use, unguarded, which races between
// parallel tests.
var setUp sync.Once

// Reporter takes what the player cannot answer by the protocol, such as a client that breaks it (ReportError), and the
// work to do once the player's user is done with it (RegisterCleanup). A test gives its own testing.TB's Errorf and
// Cleanup; a replay build, the core's log. Its functions are fields, not an interface's methods, so that testing.TB's
// names need not be ours.
type Reporter struct {
	ReportError     func(format string, args ...any)
	RegisterCleanup func(func())
}

// Server is one player of WhatsApp's servers: its chat socket and its media host.
type Server struct {
	reporter             Reporter
	network              *pipeNetwork
	client               *http.Client // reaches the player alone, whatever the host
	dir                  string       // where each device's store goes
	ctx                  context.Context
	intermediate, static *keys.KeyPair
	chatPath             string // socket.URL's path, where the player serves the chat socket
	webHost              string // socket.Origin's host, where the player serves the web client's page

	mu         sync.Mutex
	sessions   map[*session]struct{}
	companions map[types.JID]*linkedCompanion
	saved      map[types.JID]bool          // the devices this player stored as linked (saveLinkedDevice)
	paused     map[types.JID]time.Duration // the companions banned temporarily, each with the ban's length (PauseCompanion)
	phones     map[types.JID]*Phone
	qr         *pairingOffer
	offline    bool
	offlineOn  types.MessageID // the message whose receipt takes the network away (SetOfflineOnReceipt)
	files      map[string][]byte
	gone       map[string]bool
	mediaKeys  map[string][]byte // the media key of each history blob the player keeps (KeepMediaHistory)
	failing    map[string]int    // how many more fetches of each file fail
	fetches    map[string]int    // how many times each file was fetched
	sends      []Send            // what companions sent, not yet taken
	refusals   []int             // the error codes the player answers the next messages companions send with
	refused    []Send            // what companions sent that the player refused, not yet taken
	heldAck    chan time.Time
	heldUpload *mediaUpload
	retries    []ReceiptRetry    // the re-upload requests companions sent, not yet taken
	reads      []Read            // the reads companions sent, not yet taken
	typings    []Typing          // the chat states companions sent, not yet taken
	answers    []time.Time       // when the player says the next messages companions send were sent (AnswerSend)
	prekeys    map[types.JID]int // how many prekeys each device has uploaded
	uploads    int
	visits     int                      // how many times a client fetched the web client's page
	stores     int                      // how many device stores the player has opened in dir
	receipted  map[types.MessageID]bool // the messages a companion has sent a receipt for
	changed    chan struct{}            // closed, and made anew, when a companion logs in, sends a receipt or its socket closes
	running    sync.WaitGroup
}

// session is one open chat socket.
type session struct {
	conn   *websocket.Conn
	silent atomic.Bool

	jid       types.JID       // the linked companion on this socket, guarded by Server.mu
	transport *noiseTransport // set with jid after the handshake
	closed    bool            // the player has closed the socket, guarded by Server.mu
}

// New starts a player of WhatsApp's servers, on a network of its own, that keeps each device's store in dir and
// reports to reporter. When reporter's user is done, it closes, and every socket open to it with it.
func New(reporter Reporter, dir string) (*Server, error) {
	chat, err := url.Parse(socket.URL)
	if err != nil {
		return nil, fmt.Errorf("player: whatsmeow's socket.URL: %w", err)
	}
	web, err := url.Parse(socket.Origin)
	if err != nil {
		return nil, fmt.Errorf("player: whatsmeow's socket.Origin: %w", err)
	}
	setUp.Do(func() {
		whatsmeow.WACertPubKey = *root.Pub
		libsignal.RouteLogger(zerolog.Nop())
	})
	ctx, cancel := context.WithCancel(context.Background())
	s := &Server{reporter: reporter, dir: dir, ctx: ctx, intermediate: keys.NewKeyPair(), static: keys.NewKeyPair(),
		chatPath: chat.Path, webHost: web.Host, sessions: map[*session]struct{}{}, saved: map[types.JID]bool{},
		paused:     map[types.JID]time.Duration{},
		companions: map[types.JID]*linkedCompanion{}, phones: map[types.JID]*Phone{}, files: map[string][]byte{},
		gone: map[string]bool{}, mediaKeys: map[string][]byte{}, failing: map[string]int{},
		fetches: map[string]int{}, prekeys: map[types.JID]int{}, receipted: map[types.MessageID]bool{},
		changed: make(chan struct{})}
	s.network = servePipeNetwork(http.HandlerFunc(s.serveHTTP), reporter)
	s.client = s.network.makeClient()
	reporter.RegisterCleanup(func() {
		s.SetOffline(true)
		cancel()
		s.running.Wait()
		s.client.CloseIdleConnections()
		s.network.close()
	})
	return s, nil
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

// SetOfflineOnReceipt takes the network away as SetOffline does once a companion has sent its receipt for the message
// id: the receipt arrives, and the socket it came on closes before the next message can go out on it.
func (s *Server) SetOfflineOnReceipt(id types.MessageID) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.offlineOn = id
}

// Silence leaves every open socket open but silent: the player reads what the client sends and answers nothing, not
// even a keepalive. A socket opened afterwards answers.
func (s *Server) Silence() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for open := range s.sessions {
		open.silent.Store(true)
	}
}

func (s *Server) closeSessions() {
	s.mu.Lock()
	open := make([]*session, 0, len(s.sessions))
	for each := range s.sessions {
		each.closed = true
		open = append(open, each)
	}
	s.wakeAwaitsLocked()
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
		s.reporter.ReportError("player: closing a socket: %v", err)
	}
}

func (s *Server) serveHTTP(writer http.ResponseWriter, request *http.Request) {
	switch {
	case request.URL.Path == s.chatPath:
		s.serveSocket(writer, request)
	case request.Method == http.MethodGet && request.Host == s.webHost && request.URL.Path == "/":
		s.serveWeb(writer)
	case request.Method == http.MethodPost && strings.HasPrefix(request.URL.Path, "/mms/"):
		s.uploadMedia(writer, request)
	case request.Method == http.MethodDelete && strings.HasPrefix(request.URL.Path, "/mms/"):
		s.removeMedia(writer, request)
	default:
		s.downloadMedia(writer, request)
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
		s.reporter.ReportError("player: %v", err)
		return
	}
	conn.SetReadLimit(socket.FrameMaxSize)
	open := &session{conn: conn}
	s.mu.Lock()
	s.sessions[open] = struct{}{}
	s.mu.Unlock()
	err = s.serveSession(open)
	s.mu.Lock()
	delete(s.sessions, open)
	s.wakeAwaitsLocked()
	s.mu.Unlock()
	if !errors.As(err, new(noiseClosed)) {
		s.reporter.ReportError("player: the client broke the protocol: %v", err)
	}
	s.closeSocket(conn)
}

// serveSession runs one chat socket: the handshake, the login, then an answer to each node until the client leaves.
func (s *Server) serveSession(open *session) error {
	frames := &noiseFrameConn{conn: open.conn, ctx: s.ctx}
	send, receive, payload, err := s.answerNoiseHandshake(frames)
	if err != nil {
		return err
	}
	transport := &noiseTransport{frames: frames, send: send, receive: receive}
	jid := types.NewJID(strconv.FormatUint(payload.GetUsername(), 10), types.DefaultUserServer)
	jid.Device = uint16(payload.GetDevice())
	var lid types.JID
	s.mu.Lock()
	companion := s.companions[jid]
	if companion != nil {
		lid = companion.lid
	}
	known := companion != nil || s.saved[jid]
	expire, paused := s.paused[jid]
	s.mu.Unlock()
	var pairing *pairingOffer
	if paused {
		// The ban is the login's answer, and the companion's socket is never listed as its open login.
		companion = nil
		err = refusePausedCompanion(transport, expire)
	} else {
		pairing, err = s.greetPairing(transport, payload, lid, known)
	}
	if err != nil {
		return err
	}
	if companion != nil {
		// Listed only once <success> has gone out, as WhatsApp's server sends it before any message: a replay that
		// served on the login before then would reach the companion ahead of its greeting.
		s.mu.Lock()
		open.jid, open.transport = jid, transport
		s.wakeAwaitsLocked()
		s.mu.Unlock()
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
				switch _, removes := node.GetOptionalChildByTag("remove-companion-device"); {
				case node.Attrs["xmlns"] == "md" && removes:
					answer = new(s.removeCompanion(jid, node))
				case node.Attrs["xmlns"] == "md":
					if err := s.registerPairing(transport, pairing, node); err != nil {
						return err
					}
					continue
				default:
					answer = new(s.answerInfoQuery(jid, node))
					if _, active := node.GetOptionalChildByTag("active"); active && node.Attrs["xmlns"] == "passive" {
						// The offline sync, here of nothing, goes before the answer. Either order works: a client that disconnects
						// on Connected, which the answer brings, drops a frame still in flight
						// (TestAFrameStillInFlightAsItsSocketClosesIsDropped).
						sync := waBinary.Node{Tag: "ib", Content: []waBinary.Node{
							{Tag: "offline", Attrs: waBinary.Attrs{"count": "0"}}}}
						if err := transport.write(sync); err != nil {
							return err
						}
					}
				}
			case "result":
				if _, signed := node.GetOptionalChildByTag("pair-device-sign"); signed {
					answer = &waBinary.Node{Tag: "stream:error", Attrs: waBinary.Attrs{"code": pairingLoginAgain}}
				}
			}
		case "message":
			ack, err := s.acceptSend(open, node)
			if err != nil {
				return err
			}
			answer = &ack
		case "chatstate":
			if err := s.recordTyping(node); err != nil {
				return err
			}
		case "receipt":
			s.recordReceipt(node)
			switch node.Attrs["type"] {
			case "server-error":
				if err := s.recordReceiptRetry(node); err != nil {
					return err
				}
			case "read", "read-self":
				if err := s.recordRead(node); err != nil {
					return err
				}
			}
		}
		if answer != nil {
			if err := transport.write(*answer); err != nil {
				return err
			}
		}
	}
}

// answerInfoQuery answers one info query from device: the media hosts, its prekeys (an upload, kept count of, and the
// count), the keys of a device to start a session with, each user's devices, the updates to an app state collection, a
// profile picture as not set, a privacy token's issue, a keepalive or passive mode with an empty result, and anything
// else as not implemented, as WhatsApp answers a query it does not know.
func (s *Server) answerInfoQuery(device types.JID, query *waBinary.Node) waBinary.Node {
	result := makeResult(query)
	switch query.Attrs["xmlns"] {
	case "w:m":
		result.Content = []waBinary.Node{{Tag: "media_conn",
			Attrs: waBinary.Attrs{"auth": "phone", "ttl": strconv.Itoa(int(mediaHostsTTL.Seconds())),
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
		} else if wanted, ok := query.GetOptionalChildByTag("key"); ok {
			users := []waBinary.Node{}
			for _, user := range wanted.GetChildren() {
				jid, _ := user.Attrs["jid"].(types.JID)
				users = append(users, s.listSendKeys(jid))
			}
			result.Content = []waBinary.Node{{Tag: "list", Content: users}}
		}
	case "usync":
		users := []waBinary.Node{}
		if list, ok := query.GetOptionalChildByTag("usync", "list"); ok {
			// Each user once, though a query names one twice, as a send to the account's own chat does.
			listed := map[types.JID]bool{}
			for _, user := range list.GetChildren() {
				jid, _ := user.Attrs["jid"].(types.JID)
				if listed[jid] {
					continue
				}
				listed[jid] = true
				users = append(users, waBinary.Node{Tag: "user", Attrs: waBinary.Attrs{"jid": jid},
					Content: []waBinary.Node{{Tag: "devices", Content: []waBinary.Node{
						{Tag: "device-list", Content: s.listSendDevices(jid)}}}}})
			}
		}
		result.Content = []waBinary.Node{{Tag: "usync", Content: []waBinary.Node{{Tag: "list", Content: users}}}}
	case "w:sync:app:state":
		return s.answerAppState(device, query, result)
	case "w:profile:picture": // as for an account that set none
		return makeQueryError(result, "404", "item-not-found")
	case "privacy": // a privacy token the client issues to a chat it sends to, which the server takes
		if _, issue := query.GetOptionalChildByTag("tokens"); !issue || query.Attrs["type"] != "set" {
			return makeQueryError(result, "501", "feature-not-implemented")
		}
	case "blocklist": // as for an account that blocked no one, addressed by LID
		if query.Attrs["type"] != "get" {
			return makeQueryError(result, "501", "feature-not-implemented")
		}
		result.Content = []waBinary.Node{{Tag: "list", Attrs: waBinary.Attrs{"addressing_mode": "lid"}}}
	case "passive", "w:p":
	default:
		return makeQueryError(result, "501", "feature-not-implemented")
	}
	return result
}

// makeResult is the empty result of query, from WhatsApp's server.
func makeResult(query *waBinary.Node) waBinary.Node {
	return waBinary.Node{Tag: "iq",
		Attrs: waBinary.Attrs{"id": query.Attrs["id"], "type": "result", "from": types.ServerJID}}
}

func makeQueryError(result waBinary.Node, code, text string) waBinary.Node {
	result.Attrs["type"] = "error"
	result.Content = []waBinary.Node{{Tag: "error", Attrs: waBinary.Attrs{"code": code, "text": text}}}
	return result
}

// Phone is the primary phone of one account, on WhatsApp's side of the player. It links a companion either way a phone
// does under Linked devices. By code: the companion asks for a code (companion_hello) and shows it; the owner types it
// (EnterCode), so the phone sends its ephemeral key sealed under the code; the companion answers with its key bundle
// (companion_finish). By QR code: the owner scans the code the companion shows (Scan), which holds the companion's
// identity key and the secret it pairs under. Either way the phone then signs the companion's identity
// (pair-success) and, once the companion countersigns it (pair-device-sign), the player has it log in again. The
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

	mu       sync.Mutex
	appState *appState
	code     *codePairing
}

// AddPhone gives the player a phone for user's account. A companion that pairs with it becomes the account's device 1.
func (s *Server) AddPhone(user string) (*Phone, error) {
	return s.AddPhoneWithLID(user, types.JID{User: user + "0", Device: 1, Server: types.HiddenUserServer})
}

// AddPhoneWithLID is AddPhone, but the companion it links gets lid, the account's LID with the companion's device, and
// is that device of user's account.
func (s *Server) AddPhoneWithLID(user string, lid types.JID) (*Phone, error) {
	phone, err := s.makePhone(user, lid)
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.phones[types.NewJID(user, types.DefaultUserServer)] = phone
	return phone, nil
}

// makePhone is the phone of user's account, whose companion gets lid, its store saved as the account's device 0.
func (s *Server) makePhone(user string, lid types.JID) (*Phone, error) {
	container, err := s.openDeviceContainer()
	if err != nil {
		return nil, err
	}
	device := container.NewDevice()
	if err := s.saveLinkedDevice(device, types.NewJID(user, types.DefaultUserServer), device.IdentityKey); err != nil {
		return nil, err
	}
	return &Phone{server: s, user: user, lid: lid, store: device}, nil
}

// formatNow is the time a node of WhatsApp's server carries, in Unix seconds.
func formatNow() string { return strconv.FormatInt(time.Now().Unix(), 10) }

// signParts is signer's signature of the parts, one after another, as whatsmeow checks a certificate's and a linked
// device's.
func signParts(signer *keys.KeyPair, parts ...[]byte) []byte {
	signature := ecc.CalculateSignature(ecc.NewDjbECPrivateKey(*signer.Priv), bytes.Join(parts, nil))
	return signature[:]
}

// isPhoneDevice says whether jid is p, the account's device 0, by its number or its LID.
func (p *Phone) isPhoneDevice(jid types.JID) bool {
	return jid.Device == 0 && (jid.Server == types.DefaultUserServer && jid.User == p.user ||
		jid.Server == types.HiddenUserServer && jid.User == p.lid.User)
}
