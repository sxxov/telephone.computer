package whatsapp_test

import (
	"context"
	"database/sql"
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

// mautrix-whatsapp, under bridgev2 and the core's Matrix side, logs in by pairing code as the app will: the user gives
// the account's number, the phone's owner types the code it shows, and the login connects as the account's new
// device. Nothing in it dials the internet: the bridge dials through the fake alone, and the web client's version,
// which the connector fetches at its first connect, comes from the fake. The case runs alone, since mautrix-whatsapp
// sets whatsmeow's process-wide device properties and version, which every whatsmeow client reads as it connects.
func TestTheConnectorLogsInByPairingCodeOverTheFake(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		server := whatsapptest.New(t)
		phone := server.Phone(user)
		br, network, logged := startBridge(t, server)
		ul := pairByCode(t, br, network, phone, nil)
		synctest.Wait()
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
}

// whatsmeow tells the login that the pairing succeeded from a goroutine of its own, after it has sent the server the
// countersigned identity; the server's answer, the 515 that has the companion log in again, comes in on the socket's.
// Under load the 515 comes first, and the login still completes as the account's new device. The case holds whatsmeow's
// goroutine between the two, where it logs the pairing, until everything else in the bubble waits, so the 515 always
// comes first. Like the case above, it runs alone.
func TestThePairingCodeLoginCompletesWhenTheReconnectComesBeforePairSuccess(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		server := whatsapptest.New(t)
		phone := server.Phone(user)
		br, network, logged := startBridge(t, server)
		var held *pairedLate
		ul := pairByCode(t, br, network, phone, func(client *whatsmeow.Client) {
			held = &pairedLate{Logger: client.Log, t: t}
			client.Log = held
			client.AddEventHandler(func(evt any) {
				if _, ok := evt.(*events.ManualLoginReconnect); ok {
					held.reconnected.Store(true)
				}
			})
		})
		synctest.Wait()
		if holds := held.holds.Load(); holds != 1 {
			t.Errorf("whatsmeow's goroutine was held %d times before it told of the pairing; want once", holds)
		}
		if !ul.Client.IsLoggedIn() || ul.RemoteName != "+"+user {
			t.Errorf("logged in as %q: %t; want %q, logged in", ul.RemoteName, ul.Client.IsLoggedIn(), "+"+user)
		}
		if errs := logged.String(); errs != "" {
			t.Errorf("bridgev2 or the connector logged errors: %s", errs)
		}
	})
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

// pairByCode runs the connector's pairing-code login to its end, the phone's owner typing the code it shows, and
// returns the user's login it makes. prepare, unless nil, gets the login's whatsmeow client before it connects.
func pairByCode(t *testing.T, br *bridgev2.Bridge, network *connector.WhatsAppConnector,
	phone *whatsapptest.Phone, prepare func(*whatsmeow.Client),
) *bridgev2.UserLogin {
	ctx := t.Context()
	u, err := br.GetUserByMXID(ctx, bridge.UserID)
	if err != nil {
		t.Fatal(err)
	}
	login, err := network.CreateLogin(ctx, u, connector.LoginFlowIDPhone)
	if err != nil {
		t.Fatal(err)
	}
	step, err := login.Start(ctx)
	if err != nil || step.Type != bridgev2.LoginStepTypeUserInput {
		t.Fatalf("the login started with %+v, %v; want a step asking for the number", step, err)
	}
	if prepare != nil {
		prepare(login.(*connector.WALogin).Client)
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
	if err != nil || step.Type != bridgev2.LoginStepTypeComplete {
		t.Fatalf("the typed code gave %+v, %v; want the login complete", step, err)
	}
	return step.CompleteParams.UserLogin
}
