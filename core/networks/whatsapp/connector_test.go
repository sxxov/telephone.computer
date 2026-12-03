package whatsapp_test

import (
	"context"
	"database/sql"
	"log/slog"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"

	"go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types/events"
	waLog "go.mau.fi/whatsmeow/util/log"
	"maunium.net/go/mautrix/bridgev2"

	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/network"
	"telephone.computer/core/harness/phone"
	"telephone.computer/core/networks/whatsapp"
	"telephone.computer/core/store"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/logging"
)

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
	product := whatsapp.New()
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
	return started{br: br, network: whatsapp.UnwrapUpstream(product.Connector), store: core, logged: logged,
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
