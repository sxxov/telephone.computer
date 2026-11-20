// Package bridgetest runs bridgev2's own Bridge in a test: the L1 shape for code that drives bridgev2. The Bridge is
// upstream's, started as upstream starts one, over the network connector and the Matrix side the test gives, with
// nothing of ours between them. Over a Network, each login's client is the test's own, so a case says what the network
// answers, and reads what bridgev2 did through the Matrix side or the client.
package bridgetest

import (
	"context"
	"database/sql"
	"errors"

	"github.com/rs/zerolog"
	"go.mau.fi/util/configupgrade"
	"go.mau.fi/util/dbutil"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/bridgeconfig"
	"maunium.net/go/mautrix/bridgev2/commands"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/id"
)

// Network is a network connector as a network package hands bridgev2 one: it names the network, gives each login the
// client the test makes for it, and resets every login's connection as the test says. It has no login flows, config
// or optional features of its own.
type Network struct {
	// ID is the network's id, as its connector names itself.
	ID string
	// Client is the client of a login bridgev2 loads.
	Client func(*bridgev2.UserLogin) bridgev2.NetworkAPI
	// Reset, when set, resets every login's connection, as a NetworkResettingNetwork does; else a reset does nothing.
	Reset func(*bridgev2.Bridge)
	// Capabilities, when set, are the network's general capabilities; else it has none.
	Capabilities *bridgev2.NetworkGeneralCapabilities

	bridge *bridgev2.Bridge
}

var (
	_ bridgev2.NetworkConnector        = (*Network)(nil)
	_ bridgev2.NetworkResettingNetwork = (*Network)(nil)
)

func (n *Network) Init(br *bridgev2.Bridge) { n.bridge = br }

func (n *Network) Start(context.Context) error { return nil }

func (n *Network) GetName() bridgev2.BridgeName {
	return bridgev2.BridgeName{DisplayName: n.ID, NetworkID: n.ID, DefaultPort: 1}
}

func (n *Network) GetDBMetaTypes() database.MetaTypes { return database.MetaTypes{} }

func (n *Network) GetCapabilities() *bridgev2.NetworkGeneralCapabilities {
	if n.Capabilities == nil {
		return &bridgev2.NetworkGeneralCapabilities{}
	}
	return n.Capabilities
}

func (n *Network) GetConfig() (string, any, configupgrade.Upgrader) { return "", nil, nil }

func (n *Network) LoadUserLogin(_ context.Context, ul *bridgev2.UserLogin) error {
	ul.Client = n.Client(ul)
	return nil
}

func (n *Network) GetLoginFlows() []bridgev2.LoginFlow { return nil }

func (n *Network) CreateLogin(context.Context, *bridgev2.User, string) (bridgev2.LoginProcess, error) {
	return nil, errors.ErrUnsupported
}

func (n *Network) GetBridgeInfoVersion() (int, int) { return 1, 1 }

func (n *Network) ResetHTTPTransport() {}

func (n *Network) ResetNetworkConnections() {
	if n.Reset != nil {
		n.Reset(n.bridge)
	}
}

// NoMatrix stands in for the Matrix side of code that drives bridgev2's logins and nothing they bridge: it starts and
// stops, and has no bot. Any other call reaches the nil MatrixConnector it embeds, and panics.
type NoMatrix struct{ bridgev2.MatrixConnector }

func (NoMatrix) Init(*bridgev2.Bridge) {}

func (NoMatrix) Start(context.Context) error { return nil }

func (NoMatrix) PreStop() {}

func (NoMatrix) Stop() {}

func (NoMatrix) BotIntent() bridgev2.MatrixAPI { return nil }

// Setup is a bridge to start.
type Setup struct {
	// DB is bridgev2's database, such as an empty file of shared/sqlitetest's. The bridge closes it when it stops.
	DB *sql.DB
	// Matrix is the Matrix side, which bridgev2 calls with what it bridges.
	Matrix bridgev2.MatrixConnector
	// Network is the network connector: a Network, or a network's own, such as mautrix-whatsapp's.
	Network bridgev2.NetworkConnector
	// Config is bridgev2's config.
	Config bridgeconfig.BridgeConfig
	// Log is bridgev2's logger. The zero Logger logs nothing.
	Log zerolog.Logger
	// User is the Matrix user whose logins Logins are.
	User   id.UserID
	Logins []database.UserLogin
}

// Bridge is a started bridge: bridgev2's own, and the user's logins, in the order the Setup gave them.
type Bridge struct {
	*bridgev2.Bridge
	Logins []*bridgev2.UserLogin
}

// Start starts the bridge s describes as bridgev2 starts one, StartConnectors, and signs the user in to each login.
// bridgev2 connects no login: the code under test does. Its caller stops it.
func Start(ctx context.Context, s Setup) (*Bridge, error) {
	db, err := dbutil.NewWithDB(s.DB, "sqlite3")
	if err != nil {
		return nil, err
	}
	config := s.Config
	b := &Bridge{Bridge: bridgev2.NewBridge("test", db, s.Log, &config, s.Matrix, s.Network,
		commands.NewProcessor)}
	if err := b.StartConnectors(ctx); err != nil {
		b.Stop()
		return nil, err
	}
	user, err := b.GetUserByMXID(ctx, s.User)
	if err != nil {
		b.Stop()
		return nil, err
	}
	for i := range s.Logins {
		ul, err := user.NewLogin(ctx, &s.Logins[i], nil)
		if err != nil {
			b.Stop()
			return nil, err
		}
		b.Logins = append(b.Logins, ul)
	}
	return b, nil
}

// Stop stops the bridge as bridgev2 stops one, which disconnects each login and closes the database, and ends each
// login's bridge state queue, which bridgev2 leaves running until the login is deleted. Nothing it started then runs.
func (b *Bridge) Stop() {
	b.Bridge.Stop()
	for _, ul := range b.GetAllCachedUserLogins() {
		ul.BridgeState.Destroy()
	}
}
