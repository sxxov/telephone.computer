package whatsapp_test

import (
	"context"
	"database/sql"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"

	"github.com/rs/zerolog"
	"go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/util/dbutil"
	"go.mau.fi/util/exhttp"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types/events"
	waLog "go.mau.fi/whatsmeow/util/log"
	"gopkg.in/yaml.v3"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/bridgeconfig"
	"maunium.net/go/mautrix/bridgev2/commands"

	"telephone.computer/core/bridge"
	"telephone.computer/core/networks/whatsapp/whatsapptest"
	"telephone.computer/core/store"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/sqlitetest"
)

// The templates of a case's databases: core.sqlite, and bridgev2's, where mautrix-whatsapp keeps whatsmeow's device
// store too, which refuses SQLite without foreign keys.
var (
	coreSQLite     = sqlitetest.New(store.Open)
	upstreamSQLite = sqlitetest.New(func(_ context.Context, path string) (*sql.DB, error) {
		return sql.Open("sqlite3", "file:"+path+"?_foreign_keys=on")
	})
)

// user is the account the fake's phone pairs the connector to.
const user = "15550000001"

// matrix is the core's Matrix side, telling bridgev2 how the bridge dials (bridgev2's
// MatrixConnectorWithHTTPSettings): through the fake alone.
type matrix struct {
	*bridge.Connector
	dial exhttp.ClientSettings
}

func (m matrix) GetHTTPClientSettings() exhttp.ClientSettings { return m.dial }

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
		"by pairing code": {flow: connector.LoginFlowIDPhone, link: byCode(nil)},
		// whatsmeow tells the login that the pairing succeeded from a goroutine of its own, after it has sent the
		// server the countersigned identity; the server's answer, the 515 that has the companion log in again, comes
		// in on the socket's. Under load the 515 comes first, and the login still completes.
		"by pairing code, the 515 before PairSuccess": {flow: connector.LoginFlowIDPhone, link: byCode(reconnectFirst)},
		// The server rotates the secret the QR codes hold while the login shows them, and the owner scans a later
		// code, which the login shows once its time comes: the login shows the code it showed with the new secret,
		// then the next, and links under the new secret.
		"by QR code, rotated while shown": {flow: connector.LoginFlowIDQR, link: byQR},
	} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				server := whatsapptest.New(t)
				phone := server.Phone(user)
				br, network, logged := startBridge(t, server)
				u, err := br.GetUserByMXID(t.Context(), bridge.UserID)
				if err != nil {
					t.Fatal(err)
				}
				login, err := network.CreateLogin(t.Context(), u, test.flow)
				if err != nil {
					t.Fatal(err)
				}
				step := test.link(t, login, phone)
				if step.Type != bridgev2.LoginStepTypeComplete {
					t.Fatalf("the login ended with %+v; want it complete", step)
				}
				synctest.Wait()
				ul := step.CompleteParams.UserLogin
				if !ul.Client.IsLoggedIn() || ul.RemoteName != "+"+user {
					t.Errorf("logged in as %q: %t; want %q, logged in", ul.RemoteName, ul.Client.IsLoggedIn(), "+"+user)
				}
				if visits := server.Visits(); visits != 1 {
					t.Errorf("the connector fetched the fake's web client page %d times; want once", visits)
				}
				if errs := logged.String(); errs != "" {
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
type link func(t *testing.T, login bridgev2.LoginProcess, phone *whatsapptest.Phone) *bridgev2.LoginStep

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

// startBridge starts bridgev2 over mautrix-whatsapp and the core's Matrix side, dialing server alone, and returns
// what bridgev2, the connector and the core's Matrix side log at error level, such as a failed fetch.
func startBridge(t *testing.T, server *whatsapptest.Server) (*bridgev2.Bridge, *connector.WhatsAppConnector,
	*logtest.Writer,
) {
	network := &connector.WhatsAppConnector{}
	if err := yaml.Unmarshal([]byte(connector.ExampleConfig), &network.Config); err != nil {
		t.Fatal(err)
	}
	db, err := dbutil.NewWithDB(upstreamSQLite.Open(t), "sqlite3")
	if err != nil {
		t.Fatal(err)
	}
	logged := &logtest.Writer{}
	config := bridgeconfig.BridgeConfig{CommandPrefix: "!wa", Permissions: bridgeconfig.PermissionConfig{
		string(bridge.UserID): &bridgeconfig.Permissions{SendEvents: true, Login: true},
	}}
	br := bridgev2.NewBridge("whatsapp", db, zerolog.New(logged).Level(zerolog.ErrorLevel), &config,
		matrix{Connector: bridge.New(coreSQLite.Open(t), logging.New(logged)), dial: server.Settings()}, network,
		func(br *bridgev2.Bridge) bridgev2.CommandProcessor { return commands.NewProcessor(br) })
	if err := br.StartConnectors(t.Context()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { // before the fake closes, so no login reconnects to a fake that is gone
		br.Stop()
		for _, ul := range br.GetAllCachedUserLogins() {
			ul.BridgeState.Destroy()
		}
	})
	return br, network, logged
}

// byCode links by pairing code: the user gives the account's number, and the phone's owner types the code the login
// shows. prepare, unless nil, gets the login's whatsmeow client before it connects, and returns a check for the end.
func byCode(prepare func(*testing.T, *whatsmeow.Client) func()) link {
	return func(t *testing.T, login bridgev2.LoginProcess, phone *whatsapptest.Phone) *bridgev2.LoginStep {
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
		if err := phone.EnterCode(step.DisplayAndWaitParams.Data); err != nil {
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

// byQR links by QR code, the server rotating the codes' secret while the login shows the first, and the phone's
// owner scanning the second once the login shows it, a minute on.
func byQR(t *testing.T, login bridgev2.LoginProcess, phone *whatsapptest.Phone) *bridgev2.LoginStep {
	ctx := t.Context()
	wait := login.(bridgev2.LoginProcessDisplayAndWait)
	first, err := login.Start(ctx)
	if err != nil || first.StepID != connector.LoginStepIDQR {
		t.Fatalf("the login started with %+v, %v; want a QR code", first, err)
	}
	if err := phone.RotateQR(); err != nil {
		t.Fatal(err)
	}
	synctest.Wait()
	rotated, err := wait.Wait(ctx)
	if err != nil || rotated.StepID != connector.LoginStepIDQR {
		t.Fatalf("the rotation gave %+v, %v; want the QR code again", rotated, err)
	}
	if was, is := qr(first), qr(rotated); is == [2]string{} || is[0] != was[0] || is[1] == was[1] {
		t.Errorf("the rotation showed the code %q after %q; want the same reference with a new secret",
			rotated.DisplayAndWaitParams.Data, first.DisplayAndWaitParams.Data)
	}
	second, err := wait.Wait(ctx)
	if err != nil || second.StepID != connector.LoginStepIDQR || qr(second)[0] == qr(rotated)[0] {
		t.Fatalf("a minute on, the login gave %+v, %v; want the next QR code", second, err)
	}
	if err := phone.Scan(second.DisplayAndWaitParams.Data); err != nil {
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

// qr is the reference and the secret a QR code step shows, or nothing if it shows no linking code: its data is
// whatsmeow's link, whose fragment is the reference, the noise key, the identity key, the secret and the client type.
func qr(step *bridgev2.LoginStep) [2]string {
	_, data, _ := strings.Cut(step.DisplayAndWaitParams.Data, "#")
	if fields := strings.Split(data, ","); len(fields) == 5 {
		return [2]string{fields[0], fields[3]}
	}
	return [2]string{}
}
