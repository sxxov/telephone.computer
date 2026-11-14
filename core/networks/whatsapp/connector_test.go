package whatsapp_test

import (
	"context"
	"database/sql"
	"testing"
	"testing/synctest"

	"github.com/rs/zerolog"
	"go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/util/dbutil"
	"go.mau.fi/util/exhttp"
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
		network := &connector.WhatsAppConnector{}
		if err := yaml.Unmarshal([]byte(connector.ExampleConfig), &network.Config); err != nil {
			t.Fatal(err)
		}
		db, err := dbutil.NewWithDB(upstreamSQLite.Open(t), "sqlite3")
		if err != nil {
			t.Fatal(err)
		}
		// What bridgev2, the connector and the core's Matrix side log at error level, such as a failed fetch.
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
		ul := pairByCode(t, br, network, phone)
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

// pairByCode runs the connector's pairing-code login to its end, the phone's owner typing the code it shows, and
// returns the user's login it makes.
func pairByCode(t *testing.T, br *bridgev2.Bridge, network *connector.WhatsAppConnector,
	phone *whatsapptest.Phone,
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
