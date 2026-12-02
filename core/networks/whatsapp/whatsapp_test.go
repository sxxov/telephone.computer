package whatsapp

import (
	"context"
	"database/sql"
	"errors"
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
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types/events"
	waLog "go.mau.fi/whatsmeow/util/log"
	"maunium.net/go/mautrix/bridgev2"

	"telephone.computer/core"
	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/network"
	"telephone.computer/core/harness/phone"
	"telephone.computer/core/networks/whatsapp/libsignal"
	"telephone.computer/core/store"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/logging"
)

// Once the core has started over the WhatsApp network, libsignal logs to the core's logger, never its own default,
// which prints every line to stdout: the network's connector sets it up as its bridge is built, before any login
// exists. The test takes libsignal's process-wide logger, so it runs alone, and puts it back before it ends.
func TestOnceTheCoreStartsLibsignalLogsToTheCore(t *testing.T) {
	before := signal.Logger
	t.Cleanup(func() { signal.Logger = before })
	libsignal.RouteLogger(zerolog.Nop())
	ours := reflect.TypeOf(signal.Logger)
	signal.Logger = nil
	synctest.Test(t, func(t *testing.T) {
		c := core.New(nil, nil, New())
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

// The templates of a case's databases: core.sqlite, and bridgev2's, where mautrix-whatsapp keeps whatsmeow's device
// store too, which refuses SQLite without foreign keys.
var (
	coreSQLite     = templates.New(store.Open)
	upstreamSQLite = templates.New(func(_ context.Context, path string) (*sql.DB, error) {
		return sql.Open("sqlite3", "file:"+path+"?_foreign_keys=on")
	})
)

// user is the account the fake's phone pairs the connector to.
const user = "15550000001"

// mautrix-whatsapp, under bridgev2 and the core's Matrix side, links the account as the app will, by either of its
// login flows, and the login connects as the account's new device. Nothing in it dials the internet: the bridge dials
// through the fake alone, and the web client's version, which the connector fetches at its first connect, comes from
// the fake. The cases run one at a time, since mautrix-whatsapp sets whatsmeow's process-wide device properties and
// version, which every whatsmeow client reads as it connects.
func TestTheConnectorLinksTheAccountOverTheFake(t *testing.T) {
	for name, test := range map[string]struct {
		flow string
		link link
	}{
		// The user gives the account's number, and the phone's owner types the code the login shows.
		"by pairing code": {flow: connector.LoginFlowIDPhone, link: linkByCode(nil)},
		// whatsmeow tells the login that the pairing succeeded from a goroutine of its own, after it has sent the
		// server the countersigned identity; the server's answer, the 515 that has the companion log in again, comes
		// in on the socket's. Under load the 515 comes first, and the login still completes.
		"by pairing code, the 515 before PairSuccess": {flow: connector.LoginFlowIDPhone, link: linkByCode(reconnectFirst)},
		// The server rotates the secret the QR codes hold while the login shows them, and the owner scans a later
		// code, which the login shows once its time comes: the login shows the code it showed with the new secret,
		// then the next, and links under the new secret.
		"by QR code, rotated while shown": {flow: connector.LoginFlowIDQR, link: linkByQR},
	} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				server := phone.New(t)
				handset := server.AddPhone(user)
				started := startBridge(t, server)
				u, err := started.br.GetUserByMXID(t.Context(), bridge.UserID)
				if err != nil {
					t.Fatal(err)
				}
				login, err := started.network.CreateLogin(t.Context(), u, test.flow)
				if err != nil {
					t.Fatal(err)
				}
				step := test.link(t, login, handset)
				if step.Type != bridgev2.LoginStepTypeComplete {
					t.Fatalf("the login ended with %+v; want it complete", step)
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

// redraws bounds the codes a login shows once the owner has scanned one: each is the same code again, so many mean the
// login never completes.
const redraws = 64

// link runs a login from its start to its last step, as the user and the phone's owner do.
type link func(t *testing.T, login bridgev2.LoginProcess, handset *phone.Phone) *bridgev2.LoginStep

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

// pairedLate is a pairing login's whatsmeow log. The line whatsmeow logs between sending the countersigned identity
// and telling the login of PairSuccess waits until every other goroutine in the bubble waits, so the fake's 515 has
// reached the login by then.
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
			l.t.Error("the fake's 515 had not reached the login when whatsmeow went on to tell of PairSuccess")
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

// startBridge starts bridgev2 over the product's WhatsApp network and the core's Matrix side, dialing server alone.
func startBridge(t *testing.T, server *phone.Server) started {
	product := New()
	logged := &sink.Writer{}
	core := coreSQLite.Open(t)
	media := t.TempDir()
	connector := bridge.New(core, media, logging.New(logged)).SetDialSettings(server.MakeWebSettings()).
		SetHistory(product.History)
	built, err := bridge.Build(upstreamSQLite.Open(t), connector, product.Connector, product.Config,
		slog.New(slog.NewJSONHandler(logged, &slog.HandlerOptions{Level: slog.LevelError})))
	if err != nil {
		t.Fatal(err)
	}
	br, err := network.Start(t.Context(), built, bridge.Stop, bridge.UserID)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(br.Stop) // before the fake closes, so no login reconnects to a fake that is gone
	// bridgev2 starts its disappearing-message loop in a goroutine, and a Stop before that goroutine has run misses it,
	// which then outlives the bubble. Each goroutine the start spawned runs to its first block before the test goes on.
	synctest.Wait()
	return started{br: br, network: product.Connector.(whatsApp).WhatsAppConnector, store: core, logged: logged,
		matrix: connector, media: media}
}

// linkByCode links by pairing code: the user gives the account's number, and the phone's owner types the code the login
// shows. prepare, unless nil, gets the login's whatsmeow client before it connects, and returns a check for the end.
func linkByCode(prepare func(*testing.T, *whatsmeow.Client) func()) link {
	return func(t *testing.T, login bridgev2.LoginProcess, handset *phone.Phone) *bridgev2.LoginStep {
		ctx := t.Context()
		step, err := login.Start(ctx)
		if err != nil || step.Type != bridgev2.LoginStepTypeUserInput {
			t.Fatalf("the login started with %+v, %v; want a step asking for the number", step, err)
		}
		check := func() {}
		if prepare != nil {
			check = prepare(t, login.(*connector.WALogin).Client)
		}
		step, err = login.(bridgev2.LoginProcessUserInput).SubmitUserInput(ctx,
			map[string]string{step.UserInputParams.Fields[0].ID: "+" + user})
		if err != nil || step.Type != bridgev2.LoginStepTypeDisplayAndWait {
			t.Fatalf("the number gave %+v, %v; want a code to show", step, err)
		}
		if err := handset.EnterPairingCode(step.DisplayAndWaitParams.Data); err != nil {
			t.Fatal(err)
		}
		step, err = login.(bridgev2.LoginProcessDisplayAndWait).Wait(ctx)
		if err != nil {
			t.Fatalf("the typed code gave %v; want the login complete", err)
		}
		check()
		return step
	}
}

// linkByQR links by QR code, the server rotating the codes' secret while the login shows the first, and the phone's
// owner scanning the second once the login shows it, a minute on.
func linkByQR(t *testing.T, login bridgev2.LoginProcess, handset *phone.Phone) *bridgev2.LoginStep {
	ctx := t.Context()
	wait := login.(bridgev2.LoginProcessDisplayAndWait)
	first, err := login.Start(ctx)
	if err != nil || first.StepID != connector.LoginStepIDQR {
		t.Fatalf("the login started with %+v, %v; want a QR code", first, err)
	}
	if err := handset.RotatePairingQR(); err != nil {
		t.Fatal(err)
	}
	synctest.Wait()
	rotated, err := wait.Wait(ctx)
	if err != nil || rotated.StepID != connector.LoginStepIDQR {
		t.Fatalf("the rotation gave %+v, %v; want the QR code again", rotated, err)
	}
	if was, is := readQR(first), readQR(rotated); is == [2]string{} || is[0] != was[0] || is[1] == was[1] {
		t.Errorf("the rotation showed the code %q after %q; want the same reference with a new secret",
			rotated.DisplayAndWaitParams.Data, first.DisplayAndWaitParams.Data)
	}
	second, err := wait.Wait(ctx)
	if err != nil || second.StepID != connector.LoginStepIDQR || readQR(second)[0] == readQR(rotated)[0] {
		t.Fatalf("a minute on, the login gave %+v, %v; want the next QR code", second, err)
	}
	if err := handset.ScanPairingQR(second.DisplayAndWaitParams.Data); err != nil {
		t.Fatal(err)
	}
	synctest.Wait()
	// The app waits again while the login shows a code, as bridgev2's provisioning clients do. The bubble's clock
	// stands on the code's turn, where the login may show the same code again before it completes.
	step := second
	for range redraws {
		if step, err = wait.Wait(ctx); err != nil || step.StepID != connector.LoginStepIDQR {
			break
		}
	}
	if err != nil {
		t.Fatalf("the scanned code gave %v; want the login complete", err)
	}
	return step
}

// readQR returns the reference and the secret a QR code step shows, or nothing if it shows no linking code: its data is
// whatsmeow's link, whose fragment is the reference, the noise key, the identity key, the secret and the client type.
func readQR(step *bridgev2.LoginStep) [2]string {
	_, data, _ := strings.Cut(step.DisplayAndWaitParams.Data, "#")
	if fields := strings.Split(data, ","); len(fields) == 5 {
		return [2]string{fields[0], fields[3]}
	}
	return [2]string{}
}

// Account-wide full sync is a link-time option, since WhatsApp fixes it at pairing (RFC §5.3): each of upstream's
// login flows comes again with it, and only a login by one of those asks the phone for it, in the registration its
// pairing sends as it connects. The cases run in order, a login each, which the user cancels once the phone has the
// registration, when the login shows its code: a login by upstream's flow after one with full sync asks for none, so
// the choice is each login's own.
func TestOnlyAFullHistoryFlowAsksThePhoneForFullSync(t *testing.T) {
	for _, test := range []struct {
		flow string
		want bool // whether the pairing asks for full sync
	}{
		{flow: connector.LoginFlowIDPhone},
		{flow: connector.LoginFlowIDPhone + "-full-sync", want: true},
		{flow: connector.LoginFlowIDPhone},
		{flow: connector.LoginFlowIDQR + "-full-sync", want: true},
		{flow: connector.LoginFlowIDQR},
	} {
		t.Run(test.flow, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				server := phone.New(t)
				handset := server.AddPhone(user)
				started := startBridge(t, server)
				u, err := started.br.GetUserByMXID(t.Context(), bridge.UserID)
				if err != nil {
					t.Fatal(err)
				}
				offered := map[string]bool{}
				for _, flow := range started.br.Network.GetLoginFlows() {
					offered[flow.ID] = true
				}
				if !offered[test.flow] {
					t.Fatalf("the connector offers no flow %q; it offers %v", test.flow, offered)
				}
				login, err := started.br.Network.CreateLogin(t.Context(), u, test.flow)
				if err != nil {
					t.Fatal(err)
				}
				defer login.Cancel()
				step, err := login.Start(t.Context())
				if err == nil && step.Type == bridgev2.LoginStepTypeUserInput {
					step, err = login.(bridgev2.LoginProcessUserInput).SubmitUserInput(t.Context(),
						map[string]string{step.UserInputParams.Fields[0].ID: "+" + user})
				}
				if err != nil || step.Type != bridgev2.LoginStepTypeDisplayAndWait {
					t.Fatalf("the login gave %+v, %v; want a code to show", step, err)
				}
				asked, err := handset.ReadPairingRequest()
				if err != nil || asked == nil {
					t.Fatalf("the phone was asked %v, %v; want the pairing's registration", asked, err)
				}
				if got := asked.GetRequireFullSync(); got != test.want {
					t.Errorf("the pairing asked for full sync: %t; want %t", got, test.want)
				}
			})
		})
	}
}

// Two logins live together, as the core keeps one per flow: one by upstream's phone flow, then one by its full-history
// flow, both waiting on the number. Each pairing asks for its own login's choice, whichever was created last: the
// plain one's for no full sync, then the full-history one's for it.
func TestEachOfTwoLoginsTogetherAsksThePhoneForItsOwnChoice(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		server := phone.New(t)
		handset := server.AddPhone(user)
		started := startBridge(t, server)
		u, err := started.br.GetUserByMXID(t.Context(), bridge.UserID)
		if err != nil {
			t.Fatal(err)
		}
		var logins []bridgev2.LoginProcessUserInput
		for _, flow := range []string{connector.LoginFlowIDPhone, connector.LoginFlowIDPhone + "-full-sync"} {
			login, err := started.br.Network.CreateLogin(t.Context(), u, flow)
			if err != nil {
				t.Fatal(err)
			}
			defer login.Cancel()
			if step, err := login.Start(t.Context()); err != nil || step.Type != bridgev2.LoginStepTypeUserInput {
				t.Fatalf("the %s login gave %+v, %v; want the number step", flow, step, err)
			}
			logins = append(logins, login.(bridgev2.LoginProcessUserInput))
		}
		for i, want := range []bool{false, true} {
			step, err := logins[i].SubmitUserInput(t.Context(), map[string]string{"phone_number": "+" + user})
			if err != nil || step.Type != bridgev2.LoginStepTypeDisplayAndWait {
				t.Fatalf("login %d gave %+v, %v; want a code to show", i, step, err)
			}
			asked, err := handset.ReadPairingRequest()
			if err != nil || asked == nil {
				t.Fatalf("the phone was asked %v, %v; want login %d's registration", asked, err, i)
			}
			if got := asked.GetRequireFullSync(); got != want {
				t.Errorf("login %d's pairing asked for full sync: %t; want %t", i, got, want)
			}
		}
	})
}

// connects records when a login's whatsmeow client connects, from a start the case sets.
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

// What WhatsApp's ResetNetworkConnections, which the lifecycle calls when a probe fails or the network returns, does
// to a login's connection: whatsmeow's ResetConnection replaces an open socket at once. A client the lifecycle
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

// whatsmeow logs through the waLog that mautrix-whatsapp builds on each login's zerolog (connector/client.go's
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
