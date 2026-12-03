// Package network runs bridgev2's own Bridge in a test: the L1 shape for code that drives bridgev2. The Bridge is
// upstream's, started as upstream starts one, over the network connector and the Matrix side the test gives, with
// nothing of ours between them. Over a Connector, each login's client is the test's own, so a case says what the
// network answers, and reads what bridgev2 did through the Matrix side or the client.
package network

import (
	"context"
	"errors"

	"go.mau.fi/util/configupgrade"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/status"
	"maunium.net/go/mautrix/id"
)

// Connector is a network connector as a network package hands bridgev2 one: it names the network, gives each login the
// client the test makes for it, resets every login's connection as the test says, and links logins through the
// login processes the test makes. It has no config or optional features of its own.
type Connector struct {
	// ID is the network's id, as its connector names itself.
	ID string
	// Client is the client of a login bridgev2 loads.
	Client func(*bridgev2.UserLogin) bridgev2.NetworkAPI
	// Reset, when set, resets every login's connection, as a NetworkResettingNetwork does; else a reset does nothing.
	Reset func(*bridgev2.Bridge)
	// Capabilities, when set, are the network's general capabilities; else it has none.
	Capabilities *bridgev2.NetworkGeneralCapabilities
	// Flows are the network's login flows, and Login, when set, makes a login's process on one of them; else
	// CreateLogin fails.
	Flows []bridgev2.LoginFlow
	Login func(flowID string) bridgev2.LoginProcess

	bridge *bridgev2.Bridge
}

var (
	_ bridgev2.NetworkConnector        = (*Connector)(nil)
	_ bridgev2.NetworkResettingNetwork = (*Connector)(nil)
)

func (n *Connector) Init(br *bridgev2.Bridge) { n.bridge = br }

// FindBridge returns the bridge n was given, once bridgev2 has made it: through it a test makes what the network itself
// makes, a login, a chat or a person, without reaching into the core that runs the bridge.
func (n *Connector) FindBridge() *bridgev2.Bridge { return n.bridge }

func (n *Connector) Start(context.Context) error { return nil }

func (n *Connector) GetName() bridgev2.BridgeName {
	return bridgev2.BridgeName{DisplayName: n.ID, NetworkID: n.ID, DefaultPort: 1}
}

func (n *Connector) GetDBMetaTypes() database.MetaTypes { return database.MetaTypes{} }

func (n *Connector) GetCapabilities() *bridgev2.NetworkGeneralCapabilities {
	if n.Capabilities == nil {
		return &bridgev2.NetworkGeneralCapabilities{}
	}
	return n.Capabilities
}

func (n *Connector) GetConfig() (string, any, configupgrade.Upgrader) { return "", nil, nil }

func (n *Connector) LoadUserLogin(_ context.Context, ul *bridgev2.UserLogin) error {
	ul.Client = n.Client(ul)
	return nil
}

func (n *Connector) GetLoginFlows() []bridgev2.LoginFlow { return n.Flows }

func (n *Connector) CreateLogin(_ context.Context, _ *bridgev2.User, flowID string) (bridgev2.LoginProcess, error) {
	if n.Login == nil {
		return nil, errors.ErrUnsupported
	}
	return n.Login(flowID), nil
}

func (n *Connector) GetBridgeInfoVersion() (int, int) { return 1, 1 }

func (n *Connector) ResetHTTPTransport() {}

func (n *Connector) ResetNetworkConnections() {
	if n.Reset != nil {
		n.Reset(n.bridge)
	}
}

// NoMatrix stands in for the Matrix side of code that drives bridgev2's logins and nothing they bridge: it starts and
// stops, has no bot, and takes each login's state, which bridgev2 acts on once it is sent. Any other call reaches the
// nil MatrixConnector it embeds, and panics.
type NoMatrix struct{ bridgev2.MatrixConnector }

func (NoMatrix) Init(*bridgev2.Bridge) {}

func (NoMatrix) Start(context.Context) error { return nil }

func (NoMatrix) PreStop() {}

func (NoMatrix) Stop() {}

func (NoMatrix) BotIntent() bridgev2.MatrixAPI { return nil }

func (NoMatrix) SendBridgeStatus(context.Context, *status.BridgeState) error { return nil }

// Bridge is a started bridge: bridgev2's own, and the user's logins, in the order they were given.
type Bridge struct {
	*bridgev2.Bridge
	Logins []*bridgev2.UserLogin
	stop   func(*bridgev2.Bridge)
}

// Start starts the bridge's connectors and signs the user in to each login. bridgev2 connects no login: the code
// under test does. Stop releases the bridge on error. On success, the caller stops it.
func Start(ctx context.Context, br *bridgev2.Bridge, stop func(*bridgev2.Bridge), mxid id.UserID,
	logins ...database.UserLogin,
) (*Bridge, error) {
	b := &Bridge{Bridge: br, stop: stop}
	if err := b.StartConnectors(ctx); err != nil {
		b.Stop()
		return nil, err
	}
	user, err := b.GetUserByMXID(ctx, mxid)
	if err != nil {
		b.Stop()
		return nil, err
	}
	for i := range logins {
		ul, err := user.NewLogin(ctx, &logins[i], nil)
		if err != nil {
			b.Stop()
			return nil, err
		}
		b.Logins = append(b.Logins, ul)
	}
	return b, nil
}

// Stop ends the bridge and its test logins.
func (b *Bridge) Stop() { b.stop(b.Bridge) }
