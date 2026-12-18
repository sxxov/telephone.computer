package whatsapp

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"reflect"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/rs/zerolog"
	signal "go.mau.fi/libsignal/logger"
	"go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/util/jsontime"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	waLog "go.mau.fi/whatsmeow/util/log"
	"google.golang.org/protobuf/proto"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/status"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	"telephone.computer/core"
	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/budget"
	"telephone.computer/core/harness/network"
	"telephone.computer/core/harness/phone"
	"telephone.computer/core/harness/recordings"
	"telephone.computer/core/networks/whatsapp/libsignal"
	"telephone.computer/core/replay"
	"telephone.computer/core/replay/player"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/logging"
)

// Once the core has started over the WhatsApp network, libsignal logs to the core's logger, never its own default,
// which prints every line to stdout: the network's connector sets it up as its bridge is built, before any account
// exists. The test takes libsignal's process-wide logger, so it runs alone, and puts it back before it ends.
func TestOnceTheCoreStartsLibsignalLogsToTheCore(t *testing.T) {
	before := signal.Logger
	t.Cleanup(func() { signal.Logger = before })
	libsignal.RouteLogger(zerolog.Nop())
	ours := reflect.TypeOf(signal.Logger)
	signal.Logger = nil
	synctest.Test(t, func(t *testing.T) {
		c := core.New(app.Host{}.Serve(), nil, New())
		if _, err := c.Services.Lifecycle.Start(t.Context(), &corev1.StartRequest{DataDirectory: t.TempDir()}); err != nil {
			t.Fatal(err)
		}
		defer func() {
			// bridgev2's loops start in goroutines of their own; once each waits, Close can end them.
			synctest.Wait()
			if err := c.Close(); err != nil {
				t.Error(err)
			}
		}()
		if reflect.TypeOf(signal.Logger) != ours {
			t.Errorf("libsignal logs to %T after Start; want libsignal's logger", signal.Logger)
		}
	})
}

// A bridge the core opens over WhatsApp keeps a connector of its own when the core opens the next, as a restart does.
// bridgev2 points a connector at each bridge built over it (Init), and the goroutine the connector's Start began goes
// on reading that bridge after its Stop. A connector shared with the next bridge would hand that goroutine a bridge
// that has not started, whose background context is nil.
func TestABridgeOverWhatsAppKeepsItsConnectorWhenTheNextOpens(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		product, dir, s := New(), t.TempDir(), coreSQLite.Open(t)
		first, _, _, err := bridge.Open(t.Context(), dir, s, product, false, logging.New(io.Discard))
		if err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		bridge.Stop(first)
		second, _, _, err := bridge.Open(t.Context(), dir, s, product, false, logging.New(io.Discard))
		if err != nil {
			t.Fatal(err)
		}
		defer func() {
			synctest.Wait()
			bridge.Stop(second)
		}()
		if first.Network.(whatsApp).Bridge != first {
			t.Error("the next bridge took the stopped bridge's connector, whose goroutines still read its bridge")
		}
	})
}

// coreSQLite is the template of a case's core.sqlite. Its other database is bridgev2's (network.Database), where
// mautrix-whatsapp keeps whatsmeow's device store too, which refuses SQLite without foreign keys.
var coreSQLite = templates.New(store.Open)

// user is the account the fake's phone pairs the connector to.
const user = "15550000001"

// mautrix-whatsapp, under bridgev2 and the core's Matrix side, links the account as the app will, by pairing code,
// and the link connects as the account's new device. Nothing in it dials the internet: the bridge dials
// through the fake alone, and the web client's version, which the connector fetches at its first connect, comes from
// the fake. The cases run one at a time, since mautrix-whatsapp sets whatsmeow's process-wide device properties and
// version, which every whatsmeow client reads as it connects.
func TestTheConnectorLinksTheAccountOverTheFake(t *testing.T) {
	for name, test := range map[string]struct {
		flow string
		link link
	}{
		// The user gives the account's number, and the phone's owner types the code the link shows.
		"by pairing code": {flow: connector.LoginFlowIDPhone, link: linkByCode(nil)},
		// whatsmeow tells the link that the pairing succeeded from a goroutine of its own, after it has sent the
		// server the countersigned identity; the server's answer, the 515 that has the companion log in again, comes
		// in on the socket's. Under load the 515 comes first, and the link still completes.
		"by pairing code, the 515 before PairSuccess": {flow: connector.LoginFlowIDPhone, link: linkByCode(reconnectFirst)},
	} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				server := phone.New(t)
				handset := server.AddPhone(user)
				started := startBridge(t, server, New())
				u, err := started.br.GetUserByMXID(t.Context(), bridge.UserID)
				if err != nil {
					t.Fatal(err)
				}
				process, err := started.network.CreateLogin(t.Context(), u, test.flow)
				if err != nil {
					t.Fatal(err)
				}
				step := test.link(t, process, handset)
				if step.Type != bridgev2.LoginStepTypeComplete {
					t.Fatalf("the link ended with %+v; want it complete", step)
				}
				synctest.Wait()
				ul := step.CompleteParams.UserLogin
				if !ul.Client.IsLoggedIn() || ul.RemoteName != "+"+user {
					t.Errorf("logged in as %q: %t; want %q, logged in", ul.RemoteName, ul.Client.IsLoggedIn(), "+"+user)
				}
				if visits := server.CountWebVisits(); visits != 1 {
					t.Errorf("the connector fetched the fake's web client page %d times; want once", visits)
				}
				if errs := started.logged.String(); errs != "" {
					t.Errorf("bridgev2 or the connector logged errors: %s", errs)
				}
			})
		})
	}
}

// link runs a link from its start to its last step, as the user and the phone's owner do.
type link func(t *testing.T, process bridgev2.LoginProcess, handset *player.Phone) *bridgev2.LoginStep

// The apps draw one row per network and start its first flow, so WhatsApp offers the pairing code alone, in the words
// the owner approved, and no flow shows a QR code (CN-1) or asks for account-wide history.
func TestOnlyThePairingCodeFlowIsOffered(t *testing.T) {
	flows := New().Connector.GetLoginFlows()
	if len(flows) != 1 || flows[0].ID != connector.LoginFlowIDPhone || flows[0].Name.String() != "Pairing code" {
		t.Fatalf("the flows are %+v; want the pairing code alone", flows)
	}
	const owners = "We only use your number to get your link code from WhatsApp. We never message your contacts."
	if flows[0].Description.String() != owners {
		t.Errorf("the first flow's detail is %q; want %q", flows[0].Description.String(), owners)
	}
	for _, flow := range flows {
		if strings.HasPrefix(flow.ID, connector.LoginFlowIDQR) || strings.Contains(flow.Name.String(), "QR") {
			t.Errorf("the flow %+v shows a QR code; want none", flow)
		}
	}
}

// reconnectFirst holds whatsmeow's goroutine between the two, where it logs the pairing, until everything else in the
// bubble waits, so the 515 always comes first. It returns the check that the goroutine was held once.
func reconnectFirst(t *testing.T, client *whatsmeow.Client) func() {
	held := &pairedLate{Logger: client.Log, t: t}
	client.Log = held
	client.AddEventHandler(func(evt any) {
		if _, ok := evt.(*events.ManualLoginReconnect); ok {
			held.reconnected.Store(true)
		}
	})
	return func() {
		if holds := held.holds.Load(); holds != 1 {
			t.Errorf("whatsmeow's goroutine was held %d times before it told of the pairing; want once", holds)
		}
	}
}

// pairedLate is a pairing link's whatsmeow log. The line whatsmeow logs between sending the countersigned identity
// and telling the link of PairSuccess waits until every other goroutine in the bubble waits, so the fake's 515 has
// reached the link by then.
type pairedLate struct {
	waLog.Logger
	t           *testing.T
	holds       atomic.Int32
	reconnected atomic.Bool
}

// paired is the line whatsmeow logs, in the goroutine that then tells of PairSuccess, once the server has the
// countersigned identity.
const paired = "Successfully paired %s"

func (l *pairedLate) Infof(msg string, args ...any) {
	if msg == paired {
		l.holds.Add(1)
		synctest.Wait()
		if !l.reconnected.Load() {
			l.t.Error("the fake's 515 had not reached the link when whatsmeow went on to tell of PairSuccess")
		}
	}
	l.Logger.Infof(msg, args...)
}

// started is a bridge startBridge started: bridgev2, the connector under it, the core's store the Matrix side writes,
// and what bridgev2, the connector and the Matrix side log at error level, such as a failed fetch.
type started struct {
	br      *network.Bridge
	network *connector.WhatsAppConnector
	store   *store.Store
	logged  *sink.Writer
	matrix  *bridge.Connector // the core's Matrix side, which the outbox sends through
	media   string            // the outbox's media directory, where a file the app sends is staged
}

// startBridge starts bridgev2 over product, a WhatsApp network New made, and the core's Matrix side, dialing server
// alone.
func startBridge(t *testing.T, server *phone.Server, product *bridge.Network) started {
	logged := &sink.Writer{}
	core := coreSQLite.Open(t)
	media := t.TempDir()
	connector := bridge.New(core, media, logging.New(logged)).SetDialSettings(server.MakeWebSettings()).
		SetHistory(product.History)
	built, err := bridge.Build(network.Database.Open(t), connector, product.Connector, product.Config,
		slog.New(slog.NewJSONHandler(logged, &slog.HandlerOptions{Level: slog.LevelError})))
	if err != nil {
		t.Fatal(err)
	}
	br, err := network.Start(t.Context(), built, bridge.Stop, bridge.UserID)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(br.Stop) // before the fake closes, so no account reconnects to a fake that is gone
	// bridgev2 starts its disappearing-message loop in a goroutine, and a Stop before that goroutine has run misses it,
	// which then outlives the bubble. Each goroutine the start spawned runs to its first block before the test goes on.
	synctest.Wait()
	return started{br: br, network: product.Connector.(whatsApp).WhatsAppConnector, store: core, logged: logged,
		matrix: connector, media: media}
}

// linkByCode links by pairing code: the user gives the account's number, and the phone's owner types the code the link
// shows. prepare, unless nil, gets the link's whatsmeow client before it connects, and returns a check for the end.
func linkByCode(prepare func(*testing.T, *whatsmeow.Client) func()) link {
	return func(t *testing.T, process bridgev2.LoginProcess, handset *player.Phone) *bridgev2.LoginStep {
		ctx := t.Context()
		step, err := process.Start(ctx)
		if err != nil || step.Type != bridgev2.LoginStepTypeUserInput {
			t.Fatalf("the link started with %+v, %v; want a step asking for the number", step, err)
		}
		check := func() {}
		if prepare != nil {
			check = prepare(t, process.(*connector.WALogin).Client)
		}
		step, err = process.(bridgev2.LoginProcessUserInput).SubmitUserInput(ctx,
			map[string]string{step.UserInputParams.Fields[0].ID: "+" + user})
		if err != nil || step.Type != bridgev2.LoginStepTypeDisplayAndWait {
			t.Fatalf("the number gave %+v, %v; want a code to show", step, err)
		}
		if err := handset.EnterPairingCode(step.DisplayAndWaitParams.Data); err != nil {
			t.Fatal(err)
		}
		step, err = process.(bridgev2.LoginProcessDisplayAndWait).Wait(ctx)
		if err != nil {
			t.Fatalf("the typed code gave %v; want the link complete", err)
		}
		check()
		return step
	}
}

// Two accounts' pairing-code links complete side by side, each with its own phone, even when both show codes at the same time.
func TestTwoPairingCodeLinksCompleteTogether(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		server := phone.New(t)
		started := startBridge(t, server, New())
		u, err := started.br.GetUserByMXID(t.Context(), bridge.UserID)
		if err != nil {
			t.Fatal(err)
		}
		links := []struct {
			number  string
			flow    string
			handset *player.Phone
			process bridgev2.LoginProcess
			field   string
			code    string
			login   *bridgev2.UserLogin
		}{
			{number: user, flow: connector.LoginFlowIDPhone},
			{number: "15550000002", flow: connector.LoginFlowIDPhone},
		}
		for i := range links {
			link := &links[i]
			link.handset = server.AddPhone(link.number)
			process, err := started.br.Network.CreateLogin(t.Context(), u, link.flow)
			if err != nil {
				t.Fatal(err)
			}
			defer process.Cancel()
			step, err := process.Start(t.Context())
			if err != nil || step.Type != bridgev2.LoginStepTypeUserInput {
				t.Fatalf("the %s link did not ask for a number: %v", link.flow, err)
			}
			link.process = process
			link.field = step.UserInputParams.Fields[0].ID
		}
		for i, link := range links {
			step, err := link.process.(bridgev2.LoginProcessUserInput).SubmitUserInput(t.Context(),
				map[string]string{link.field: "+" + link.number})
			if err != nil || step.Type != bridgev2.LoginStepTypeDisplayAndWait {
				t.Fatalf("link %d did not show a code: %v", i, err)
			}
			links[i].code = step.DisplayAndWaitParams.Data
		}
		for i := range links {
			link := &links[i]
			if err := link.handset.EnterPairingCode(link.code); err != nil {
				t.Fatalf("link %d could not enter the code: %v", i, err)
			}
			step, err := link.process.(bridgev2.LoginProcessDisplayAndWait).Wait(t.Context())
			if err != nil || step.Type != bridgev2.LoginStepTypeComplete {
				t.Fatalf("link %d did not complete: %v", i, err)
			}
			link.login = step.CompleteParams.UserLogin
		}
		for i, link := range links {
			if link.login.RemoteName != "+"+link.number || !link.login.Client.IsLoggedIn() {
				t.Errorf("link %d logged in as %q: %t; want its own account logged in", i, link.login.RemoteName,
					link.login.Client.IsLoggedIn())
			}
		}
	})
}

// connects records when an account's whatsmeow client connects, from a start the case sets.
type connects struct {
	mu    sync.Mutex
	start time.Time
	at    []time.Duration
}

func (c *connects) recordConnected(evt any) {
	if _, ok := evt.(*events.Connected); ok {
		c.mu.Lock()
		defer c.mu.Unlock()
		c.at = append(c.at, time.Since(c.start))
	}
}

func (c *connects) restartAt(start time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.start, c.at = start, nil
}

func (c *connects) listTimes() []time.Duration {
	c.mu.Lock()
	defer c.mu.Unlock()
	return append([]time.Duration(nil), c.at...)
}

func linkAccount(t *testing.T, server *phone.Server) *bridgev2.UserLogin {
	handset := server.AddPhone(user)
	started := startBridge(t, server, New())
	u, err := started.br.GetUserByMXID(t.Context(), bridge.UserID)
	if err != nil {
		t.Fatal(err)
	}
	process, err := started.network.CreateLogin(t.Context(), u, connector.LoginFlowIDPhone)
	if err != nil {
		t.Fatal(err)
	}
	step := linkByCode(nil)(t, process, handset)
	if step.Type != bridgev2.LoginStepTypeComplete {
		t.Fatalf("the link ended with %+v; want it complete", step)
	}
	synctest.Wait()
	return step.CompleteParams.UserLogin
}

// WhatsApp's shared fact names the chats mautrix-whatsapp's own key leaves without a receiver when bridgev2's
// SplitPortals is off, so the two cannot drift: for each kind of JID a chat has, the account's bridge, built with the
// setting off, takes a group notification from that JID, which the connector keys by makeWAPortalKey as it keys every
// chat, and bridgev2 answers the key it stored.
func TestWhatsAppSharesTheChatsItsConnectorKeysWithoutAReceiver(t *testing.T) {
	t.Parallel()
	for name, chat := range map[string]types.JID{
		"a group":                       types.NewJID("120363000000000001", types.GroupServer),
		"a Channel":                     types.NewJID("120363000000000002", types.NewsletterServer),
		"a direct chat by phone number": types.NewJID("15550000002", types.DefaultUserServer),
		"a direct chat by LID":          types.NewJID("200000000000002", types.HiddenUserServer),
		"a bot":                         types.NewJID("867051314767696", types.BotServer),
		"a broadcast list":              types.NewJID("1700000000", types.BroadcastServer),
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				server := phone.New(t)
				handset := server.AddPhone(user)
				product := New()
				product.Config.SplitPortals = false
				started := startBridge(t, server, product)
				u, err := started.br.GetUserByMXID(t.Context(), bridge.UserID)
				if err != nil {
					t.Fatal(err)
				}
				process, err := started.network.CreateLogin(t.Context(), u, connector.LoginFlowIDPhone)
				if err != nil {
					t.Fatal(err)
				}
				account := linkByCode(nil)(t, process, handset).CompleteParams.UserLogin
				synctest.Wait()
				companion := account.Client.(*connector.WhatsAppClient).Client.Store.GetJID()
				if err := server.ServeGroupAnnounce(companion, chat, true); err != nil {
					t.Fatal(err)
				}
				synctest.Wait()
				id := waid.MakePortalID(chat)
				key, err := started.br.FindPortalReceiver(t.Context(), id, account.ID)
				if err != nil {
					t.Fatal(err)
				}
				if key.ID != id {
					t.Fatal("the connector made no portal of the chat")
				}
				if unkeyed, shared := key.Receiver == "", product.IsShared(id); shared != unkeyed {
					t.Errorf("WhatsApp calls the chat shared %t; want %t, as the connector's key has a receiver: %t",
						shared, unkeyed, !unkeyed)
				}
			})
		})
	}
}

// What WhatsApp's ResetNetworkConnections, which the lifecycle calls when a probe fails or the network returns, does
// to an account's connection: whatsmeow's ResetConnection replaces an open socket at once. A client the lifecycle
// disconnected stays disconnected. One whose socket the network took, and which waits to retry, retries at the reset
// and restarts its backoff, so a resume after a long time offline does not wait for the next retry.
func TestWhatsAppsResetReconnectsEveryClientTheLifecycleDidNotDisconnect(t *testing.T) {
	for name, test := range map[string]struct {
		before  func(*bridgev2.UserLogin)
		offline time.Duration   // how long the network is away before the reset
		back    time.Duration   // when the network returns after the reset; 0: just before it
		want    []time.Duration // the connects after the reset, within the hour that follows it
	}{
		"an open socket is replaced at once": {want: []time.Duration{0}},
		"a client the lifecycle disconnected stays disconnected": {
			before: func(ul *bridgev2.UserLogin) { ul.Client.Disconnect() }},
		// whatsmeow retries 2 s later each time: at 0, 2, 6, 12, 20, 30, 42, 56 and 72 s after the drop. The network
		// returns, and the reset comes, a minute after it; without the reset the client would wait for the 72 s try.
		"a client whose socket the network took reconnects at the reset": {
			offline: time.Minute, want: []time.Duration{0}},
		// The reset's try fails, and the next waits 2 s, as the first retry after a drop does, not 18 s.
		"a reset restarts the backoff": {
			offline: time.Minute, back: time.Second, want: []time.Duration{2 * time.Second}},
	} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				server := phone.New(t)
				ul := linkAccount(t, server)
				seen := &connects{}
				ul.Client.(*connector.WhatsAppClient).Client.AddEventHandler(seen.recordConnected)
				if test.before != nil {
					test.before(ul)
				}
				if test.offline > 0 {
					server.SetOffline(true)
					time.Sleep(test.offline)
					if test.back == 0 {
						server.SetOffline(false)
					}
				}
				synctest.Wait()
				seen.restartAt(time.Now())
				ul.Bridge.ResetNetworkConnections()
				if test.back > 0 {
					time.Sleep(test.back)
					server.SetOffline(false)
				}
				time.Sleep(time.Hour)
				if got := seen.listTimes(); !slices.Equal(got, test.want) {
					t.Errorf("the client connected %v after the reset; want %v", got, test.want)
				}
			})
		})
	}
}

// whatsmeow logs through the waLog that mautrix-whatsapp builds on each account's zerolog (connector/client.go's
// NewClient), formatting JIDs into its messages: through bridge.WrapLog, a line keeps its level and none of them.
func TestWhatsmeowsLinesKeepNoneOfTheirText(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		out := sink.New(t)
		log := waLog.Zerolog(bridge.WrapLog(logging.New(out))).Sub("Client")
		log.Warnf("Failed to decrypt message from %s", sink.Sentinel+"@s.whatsapp.net")
		log.Errorf("Error handling receipt: %v", errors.New(sink.Sentinel))
		sink.Clean(t, out, sink.FormatLine(slog.LevelWarn, bridge.UpstreamLogMessage)+"}",
			sink.FormatLine(slog.LevelError, bridge.UpstreamLogMessage)+"}")
	})
}

// absentTarget is the phone-sends case's reply whose target the recording never holds: the reply alone tells what it
// quotes, as a reply whose target is older than the phone's history does.
const absentTarget = "00E4036F33ED57546E99BB3B35494857"

// The account's own number and LID, as its device knows them once paired.
var (
	ownPN  = types.NewJID("15550100001", types.DefaultUserServer)
	ownLID = types.NewJID("200000000000001", types.HiddenUserServer)
)

// findRecordedReply finds the phone-sends case's reply to the message whose id is target.
func findRecordedReply(t *testing.T, target string) *events.Message {
	entries, err := replay.ReadRecording(bytes.NewReader(recordings.ReadCase(t, "whatsapp", "phone-sends")))
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		msg, ok := entry.Decoded.(*events.Message)
		if ok && msg.Message.GetExtendedTextMessage().GetContextInfo().GetStanzaID() == target {
			return msg
		}
	}
	t.Fatalf("the phone-sends case holds no reply to %s", target)
	return nil
}

// findQuotedSender returns the user a recorded reply names as its target's sender: a contact, by their LID, as WhatsApp
// now names senders.
func findQuotedSender(t *testing.T, recorded *events.Message) networkid.UserID {
	participant, err := types.ParseJID(recorded.Message.GetExtendedTextMessage().GetContextInfo().GetParticipant())
	if err != nil || participant.Server != types.HiddenUserServer {
		t.Fatalf("the recorded reply names its target's sender %v (%v); want a LID", participant, err)
	}
	return waid.MakeUserID(participant)
}

// A WhatsApp reply converts with the copy of its target that it holds, as Matrix content, for bridgev2 to carry to
// the core with the target's sender, a contact named by their LID as the reply names them, so the core can draw the
// quote with no target. A text copy keeps its mentions,
// by the mentioned person's name. A media copy keeps its kind and caption, or its file name, never the media; an empty
// copy, which the bridge itself sent before upstream filled its quotes, and a kind with no simple form carry none.
func TestAReplyCarriesItsTargetsQuotedCopy(t *testing.T) {
	recorded := findRecordedReply(t, absentTarget)
	quoted := recorded.Message.GetExtendedTextMessage().GetContextInfo().GetQuotedMessage()
	sender := findQuotedSender(t, recorded)
	mentioned := types.NewJID("15550100002", types.DefaultUserServer)
	for name, tc := range map[string]struct {
		quoted *waE2E.Message
		want   func(mentioned id.UserID) *event.MessageEventContent
	}{
		"text, as recorded": {quoted: quoted, want: func(id.UserID) *event.MessageEventContent {
			return &event.MessageEventContent{MsgType: event.MsgText, Body: quoted.GetConversation(),
				Mentions: &event.Mentions{}}
		}},
		"text that mentions someone": {
			quoted: &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: proto.String("hi @15550100002"),
				ContextInfo: &waE2E.ContextInfo{MentionedJID: []string{mentioned.String()}}}},
			want: func(user id.UserID) *event.MessageEventContent {
				return &event.MessageEventContent{MsgType: event.MsgText, Body: "hi Bob", Format: event.FormatHTML,
					FormattedBody: `hi <a href="` + user.URI().MatrixToURL() + `">Bob</a>`,
					Mentions:      &event.Mentions{UserIDs: []id.UserID{user}}}
			},
		},
		"a photo with a caption": {
			quoted: &waE2E.Message{ImageMessage: &waE2E.ImageMessage{Caption: proto.String(quoted.GetConversation()),
				Mimetype: proto.String("image/jpeg"), JPEGThumbnail: []byte{0xff, 0xd8}}},
			want: func(id.UserID) *event.MessageEventContent {
				return &event.MessageEventContent{MsgType: event.MsgImage, Body: quoted.GetConversation(),
					FileName: "image.jpg", Info: &event.FileInfo{MimeType: "image/jpeg"}, Mentions: &event.Mentions{}}
			},
		},
		"a voice note": {
			quoted: &waE2E.Message{AudioMessage: &waE2E.AudioMessage{PTT: proto.Bool(true), Seconds: proto.Uint32(7),
				Mimetype: proto.String("audio/ogg; codecs=opus")}},
			want: func(id.UserID) *event.MessageEventContent {
				return &event.MessageEventContent{MsgType: event.MsgAudio, Body: "Voice message.ogg",
					FileName: "Voice message.ogg", Info: &event.FileInfo{MimeType: "audio/ogg; codecs=opus",
						Duration: 7000}, Mentions: &event.Mentions{},
					MSC1767Audio: &event.MSC1767Audio{Duration: 7000, Waveform: []int{}}, MSC3245Voice: &event.MSC3245Voice{}}
			},
		},
		"a captioned document, wrapped as WhatsApp sends one": {
			quoted: &waE2E.Message{DocumentWithCaptionMessage: &waE2E.FutureProofMessage{Message: &waE2E.Message{
				DocumentMessage: &waE2E.DocumentMessage{Caption: proto.String(quoted.GetConversation()),
					FileName: proto.String("notes.pdf"), Mimetype: proto.String("application/pdf")}}}},
			want: func(id.UserID) *event.MessageEventContent {
				return &event.MessageEventContent{MsgType: event.MsgFile, Body: quoted.GetConversation(),
					FileName: "notes.pdf", Info: &event.FileInfo{MimeType: "application/pdf"}, Mentions: &event.Mentions{}}
			},
		},
		"an empty copy": {quoted: &waE2E.Message{Conversation: proto.String("")}},
		"a poll":        {quoted: &waE2E.Message{PollCreationMessage: &waE2E.PollCreationMessage{}}},
	} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				r := convertReply(t, recorded, tc.quoted, "")
				ghost, err := r.bridge.GetGhostByID(t.Context(), waid.MakeUserID(mentioned))
				if err != nil {
					t.Fatal(err)
				}
				ghost.UpdateName(t.Context(), "Bob")
				converted := r.convert(t)
				switch {
				case converted.ReplyTo == nil || len(converted.Parts) != 1:
					t.Fatalf("converted %+v; want one part replying to its target", converted)
				case converted.ReplyToUser != sender:
					t.Errorf("the target's sender is %q; want %q, the contact the reply names", converted.ReplyToUser,
						sender)
				case tc.want == nil && converted.ReplyToQuote != nil:
					t.Errorf("carried %+v; want no copy", converted.ReplyToQuote)
				case tc.want == nil:
				case !compareJSON(t, converted.ReplyToQuote, tc.want(ghost.Intent.GetMXID())):
					t.Errorf("the copy is %+v; want %+v", converted.ReplyToQuote, tc.want(ghost.Intent.GetMXID()))
				}
			})
		})
	}
}

// A reply that quotes the user's own message, by their LID as WhatsApp now names its senders, names their account as
// the target's sender, which bridgev2 resolves to the user: the device knows its own LID's number from pairing.
func TestAQuoteOfTheUsersOwnMessageNamesTheirAccount(t *testing.T) {
	recorded := findRecordedReply(t, absentTarget)
	quoted := recorded.Message.GetExtendedTextMessage().GetContextInfo().GetQuotedMessage()
	for name, participant := range map[string]types.JID{"by LID": ownLID, "by number": ownPN} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				converted := convertReply(t, recorded, quoted, participant.String()).convert(t)
				if want := waid.MakeUserLoginID(ownPN); converted.ReplyToLogin != want {
					t.Errorf("the target's account is %q; want %q, the user's", converted.ReplyToLogin, want)
				}
				if converted.ReplyToQuote == nil {
					t.Error("the reply carries no copy")
				}
			})
		})
	}
}

// compareJSON reports whether two contents encode alike, as the core reads them.
func compareJSON(t *testing.T, got, want *event.MessageEventContent) bool {
	g, err := json.Marshal(got)
	if err != nil {
		t.Fatal(err)
	}
	w, err := json.Marshal(want)
	if err != nil {
		t.Fatal(err)
	}
	return bytes.Equal(g, w)
}

// reply is a recorded reply, with its quoted copy and participant as a case sets them, ready to convert by
// mautrix-whatsapp under bridgev2 and the core's Matrix side.
type reply struct {
	bridge  *bridgev2.Bridge
	convert func(t *testing.T) *bridgev2.ConvertedMessage
}

// convertReply is a recorded reply with quoted as the copy it carries and, unless empty, participant as its target's
// sender, on a device paired as the account ownPN and ownLID. Its convert fails t if bridgev2 or the connector logged
// an error.
func convertReply(t *testing.T, recorded *events.Message, quoted *waE2E.Message, participant string) reply {
	started := startBridge(t, phone.New(t), New())
	br, network := started.br, started.network
	// bridgev2's loops start in goroutines of their own; once each waits, Stop can end them.
	synctest.Wait()
	msg := proto.Clone(recorded.Message).(*waE2E.Message)
	contextInfo := msg.GetExtendedTextMessage().GetContextInfo()
	contextInfo.QuotedMessage = quoted
	if participant != "" {
		contextInfo.Participant = proto.String(participant)
	}
	device := network.DeviceStore.NewDevice()
	device.LIDs = network.DeviceStore.LIDMap
	device.ID, device.LID = &ownPN, ownLID
	convert := func(t *testing.T) *bridgev2.ConvertedMessage {
		ctx := t.Context()
		// The mapping pairing stores (whatsmeow's StoreLIDPNMapping).
		if err := device.LIDs.PutLIDMapping(ctx, ownLID, ownPN); err != nil {
			t.Fatal(err)
		}
		portal, err := br.GetPortalByKey(ctx, networkid.PortalKey{ID: waid.MakePortalID(recorded.Info.Chat),
			Receiver: waid.MakeUserLoginID(ownPN)})
		if err != nil {
			t.Fatal(err)
		}
		converted := network.MsgConv.ToMatrix(ctx, portal, whatsmeow.NewClient(device, nil), br.Bot, msg, msg,
			&recorded.Info, false, false, nil)
		if errs := started.logged.String(); errs != "" {
			t.Errorf("bridgev2 or the connector logged errors: %s", errs)
		}
		return converted
	}
	return reply{bridge: br.Bridge, convert: convert}
}

// A contact's link preview whose thumbnail has no size fields converts with its thumbnail's size, read from the
// thumbnail's header, and within the phone's memory however large a size that header declares. Each case is the
// phone-sends case's recorded reply, given a link preview with that thumbnail.
func TestALinkPreviewsThumbnailSizeTakesBoundedMemory(t *testing.T) {
	recorded := findRecordedReply(t, absentTarget)
	quoted := recorded.Message.GetExtendedTextMessage().GetContextInfo().GetQuotedMessage()
	for name, tc := range map[string]struct {
		thumbnail     []byte
		width, height event.IntOrString
	}{
		"a thumbnail": {thumbnail: budget.EncodePNG(t, 2, 1), width: 2, height: 1},
		// Decoding its pixels would take 256 MiB, ten times the budget, for 75 bytes.
		"a PNG declaring 8192x8192": {thumbnail: budget.BuildDeclaringPNG(t, 8192, 8192), width: 8192, height: 8192},
		// Decoding its pixels would take 96 MiB.
		"a JPEG declaring 8192x8192": {thumbnail: budget.BuildDeclaringJPEG(t, 8192, 8192), width: 8192, height: 8192},
	} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				msg := proto.Clone(recorded.Message).(*waE2E.Message)
				text := msg.GetExtendedTextMessage()
				text.MatchedText = proto.String("https://example.com/")
				text.Title = proto.String("Example")
				text.JPEGThumbnail = tc.thumbnail
				withPreview := *recorded
				withPreview.Message = msg
				r := convertReply(t, &withPreview, quoted, "")
				// Not parallel, so no other test's allocations join the count.
				before := budget.MeasureHeap()
				converted := r.convert(t).Parts
				if allocated := budget.MeasureHeap() - before; allocated > budget.Phone {
					t.Errorf("converting the preview allocated %d MiB; want at most the phone's %d MiB",
						allocated>>20, budget.Phone>>20)
				}
				if len(converted) != 1 || len(converted[0].Content.BeeperLinkPreviews) != 1 {
					t.Fatalf("converted %+v; want one part with one preview", converted)
				}
				preview := converted[0].Content.BeeperLinkPreviews[0]
				if preview.ImageWidth != tc.width || preview.ImageHeight != tc.height {
					t.Errorf("the preview's thumbnail is %vx%v; want %vx%v, as its header declares", preview.ImageWidth,
						preview.ImageHeight, tc.width, tc.height)
				}
			})
		})
	}
}

// findChatID returns the id of the core's chat of the account's chat.
func findChatID(t *testing.T, started started, account *bridgev2.UserLogin, chat types.JID) int64 {
	var row coredb.Chat
	if err := started.store.Read(t.Context(), func(q *coredb.Queries) error {
		var err error
		row, err = q.LoadChat(t.Context(), canon.FormatChatKey(started.network.GetName().NetworkID, string(account.ID),
			string(waid.MakePortalID(chat))))
		return err
	}); err != nil {
		t.Fatalf("finding the core's chat: %v", err)
	}
	return row.ID
}

// mautrix-whatsapp, under bridgev2 and the core's Matrix side, keeps what the account's phone sends by its LID, as
// phone-sends recorded it: each text the phone sent to the account's own chat, which WhatsApp names by the LID, is the
// row of its recorded id, from the LID. A send from this device in the chat then takes the LID as its sender, as
// WhatsApp names the user there. That the rows show as the user's own, sent, is the phonesends flow's; the sender's
// LID and the source id are not in the timeline the flow reads.
func TestTheConnectorKeepsPhoneSendsByLID(t *testing.T) {
	entries := phone.ReadRecordedCase(t, "phone-sends")
	var texts []*events.Message
	for _, entry := range entries {
		if message, ok := entry.Decoded.(*events.Message); ok && message.Message.GetReactionMessage() == nil {
			texts = append(texts, message)
		}
	}
	if len(texts) == 0 {
		t.Fatal("phone-sends holds no text the phone sent")
	}
	own := texts[0].Info.Chat
	synctest.Test(t, func(t *testing.T) {
		server := phone.New(t)
		handset := server.AddPhoneWithLID(user, phone.FindRecordedCompanion(t, entries))
		started := startBridge(t, server, New())
		ctx := t.Context()
		u, err := started.br.GetUserByMXID(ctx, bridge.UserID)
		if err != nil {
			t.Fatal(err)
		}
		process, err := started.network.CreateLogin(ctx, u, connector.LoginFlowIDPhone)
		if err != nil {
			t.Fatal(err)
		}
		account := linkByCode(nil)(t, process, handset).CompleteParams.UserLogin
		synctest.Wait()
		client := account.Client.(*connector.WhatsAppClient)
		if own.User != client.GetLID().User {
			t.Fatalf("phone-sends' texts are to %s, want the account's own chat by its LID", own)
		}
		for _, entry := range entries {
			if message, ok := entry.Decoded.(*events.Message); ok {
				if err := server.ServePhoneMessage(client.Client.Store.GetJID(), message); err != nil {
					t.Fatalf("line %d: %v", entry.Seq, err)
				}
				synctest.Wait()
			}
		}
		chat := findChatID(t, started, account, own)
		lid := waid.MakeUserID(client.GetLID())
		parts := readChatParts(t, started, chat)
		if len(parts) != len(texts) {
			t.Fatalf("the account's own chat holds %d rows, want the phone's %d texts", len(parts), len(texts))
		}
		for i, part := range parts {
			want := waid.MakeMessageID(own, texts[i].Info.Sender, texts[i].Info.ID)
			if part.SourceID.String != string(want) || part.Sender != string(lid) {
				t.Errorf("row %d is %q from %q; want %q from %q", i, part.SourceID.String, part.Sender, want, lid)
			}
		}
		server.AnswerSend(time.Now())
		rowid, err := started.matrix.SendViaOutbox(ctx, chat, bridge.OutboxText{Body: "from the app", At: time.Now()})
		synctest.Wait()
		if err != nil {
			t.Fatalf("bridgev2 took no send: %v", err)
		}
		found := false
		for _, part := range readChatParts(t, started, chat) {
			if part.Rowid == rowid {
				found = true
				if part.Sender != string(lid) || part.Status != corev1.MessageStatus_MESSAGE_STATUS_SENT {
					t.Errorf("the app's send is from %q, %s; want from %q, sent", part.Sender, part.Status, lid)
				}
			}
		}
		if !found {
			t.Error("the outbox kept no row of the app's send")
		}
		if errs := started.logged.String(); errs != "" {
			t.Errorf("bridgev2 or the connector logged errors: %s", errs)
		}
	})
}

// readChatParts reads the core's chat's message rows, oldest first.
func readChatParts(t *testing.T, started started, chat int64) []coredb.Message {
	var parts []coredb.Message
	if err := started.store.Read(t.Context(), func(q *coredb.Queries) error {
		var err error
		parts, err = q.ListChatParts(t.Context(), chat)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	return parts
}

// mautrix-whatsapp's client reports a connection whose phone was last seen 13 days ago as a transient disconnect with
// wa-phone-offline (WhatsAppClient.FillBridgeState), and the bridge reads that state as live. A dropped socket's and a
// missed keepalive's transient disconnects are not, nor is the Connected of a phone seen lately, which is reported
// as it is.
func TestAConnectionWhosePhoneIsLongUnseenIsLive(t *testing.T) {
	away := &connector.WhatsAppClient{UserLogin: &bridgev2.UserLogin{UserLogin: &database.UserLogin{
		Metadata: &waid.UserLoginMetadata{PhoneLastSeen: jsontime.Unix{Time: time.Now().Add(-13 * 24 * time.Hour)}}}}}
	if reported := away.FillBridgeState(status.BridgeState{StateEvent: status.StateConnected}); !isLiveWithPhoneOffline(
		reported) {
		t.Errorf("a connection whose phone is long unseen reports %s (%s), which is not live", reported.StateEvent,
			reported.Error)
	}
	for _, code := range []status.BridgeStateErrorCode{connector.WADisconnected, connector.WAKeepaliveTimeout} {
		if dropped := (status.BridgeState{StateEvent: status.StateTransientDisconnect, Error: code}); isLiveWithPhoneOffline(
			dropped) {
			t.Errorf("a transient disconnect with %s is live, want it not", code)
		}
	}
	seen := &connector.WhatsAppClient{UserLogin: &bridgev2.UserLogin{UserLogin: &database.UserLogin{
		Metadata: &waid.UserLoginMetadata{PhoneLastSeen: jsontime.Unix{Time: time.Now().Add(-time.Hour)}}}}}
	if reported := seen.FillBridgeState(status.BridgeState{StateEvent: status.StateConnected}); reported.StateEvent !=
		status.StateConnected {
		t.Errorf("a connection whose phone was seen an hour ago reports %s, want it connected", reported.StateEvent)
	}
}
