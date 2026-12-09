// Package network runs bridgev2's own Bridge in a test: the L1 shape for code that drives bridgev2. The Bridge is
// upstream's, started as upstream starts one, over the network connector and the Matrix side the test gives, with
// nothing of ours between them. Over a Connector, each account's client is the test's own, so a case says what the
// network answers, and reads what bridgev2 did through the Matrix side or the client.
package network

import (
	"context"
	"crypto/rand"
	"errors"
	"slices"

	"go.mau.fi/util/configupgrade"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/status"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
)

// Connector is a network connector as a network package hands bridgev2 one: it names the network, gives each account
// the client the test makes for it, resets every account's connection as the test says, and links accounts through the
// login processes the test makes. It has no config or optional features of its own.
type Connector struct {
	// ID is the network's id, as its connector names itself.
	ID string
	// Client is the client of an account bridgev2 loads.
	Client func(*bridgev2.UserLogin) bridgev2.NetworkAPI
	// Reset, when set, resets every account's connection, as a NetworkResettingNetwork does; else a reset does nothing.
	Reset func(*bridgev2.Bridge)
	// Capabilities, when set, are the network's general capabilities; else it has none.
	Capabilities *bridgev2.NetworkGeneralCapabilities
	// Flows are the network's link flows, and Link, when set, makes a link's process on one of them; else CreateLogin
	// fails.
	Flows []bridgev2.LoginFlow
	Link  func(flowID string) bridgev2.LoginProcess
	// Groups are the conversations every member shares, as a group is (IsShared); every other chat is one account's
	// own. A chat's key names its account either way, as bridgev2's SplitPortals requires.
	Groups []networkid.PortalID

	bridge *bridgev2.Bridge
}

// IsShared reports whether the conversation id names is one of the network's groups: the network package's shared
// fact (core/bridge.Network's IsShared), which the network's keys no longer tell.
func (n *Connector) IsShared(id networkid.PortalID) bool { return slices.Contains(n.Groups, id) }

var (
	_ bridgev2.NetworkConnector               = (*Connector)(nil)
	_ bridgev2.NetworkResettingNetwork        = (*Connector)(nil)
	_ bridgev2.TransactionIDGeneratingNetwork = (*Connector)(nil)
)

func (n *Connector) Init(br *bridgev2.Bridge) { n.bridge = br }

// FindBridge returns the bridge n was given, once bridgev2 has made it: through it a test makes what the network itself
// makes, an account, a chat or a person, without reaching into the core that runs the bridge.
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
	if n.Link == nil {
		return nil, errors.ErrUnsupported
	}
	return n.Link(flowID), nil
}

func (n *Connector) GetBridgeInfoVersion() (int, int) { return 1, 1 }

func (n *Connector) ResetHTTPTransport() {}

// GenerateTransactionID names a send before the network takes it, as every network the core runs does: random, as
// WhatsApp's are, so two bridges a test opens over one store never mint the same.
func (n *Connector) GenerateTransactionID(id.UserID, id.RoomID, event.Type) networkid.RawTransactionID {
	return networkid.RawTransactionID("txn-" + rand.Text())
}

func (n *Connector) ResetNetworkConnections() {
	if n.Reset != nil {
		n.Reset(n.bridge)
	}
}

// NoMatrix stands in for the Matrix side of code that drives bridgev2's accounts and nothing they bridge: it starts and
// stops, has no bot, and takes each account's state, which bridgev2 acts on once it is sent. Any other call reaches the
// nil MatrixConnector it embeds, and panics.
type NoMatrix struct{ bridgev2.MatrixConnector }

func (NoMatrix) Init(*bridgev2.Bridge) {}

func (NoMatrix) Start(context.Context) error { return nil }

func (NoMatrix) PreStop() {}

func (NoMatrix) Stop() {}

func (NoMatrix) BotIntent() bridgev2.MatrixAPI { return nil }

func (NoMatrix) SendBridgeStatus(context.Context, *status.BridgeState) error { return nil }

// Bridge is a started bridge: bridgev2's own, and the user's accounts, in the order they were given.
type Bridge struct {
	*bridgev2.Bridge
	Accounts []*bridgev2.UserLogin
	stop     func(*bridgev2.Bridge)
}

// Start starts the bridge's connectors and adds each account to the user. bridgev2 connects no account: the code
// under test does. Stop releases the bridge on error. On success, the caller stops it.
func Start(ctx context.Context, br *bridgev2.Bridge, stop func(*bridgev2.Bridge), mxid id.UserID,
	accounts ...database.UserLogin,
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
	for i := range accounts {
		ul, err := user.NewLogin(ctx, &accounts[i], nil)
		if err != nil {
			b.Stop()
			return nil, err
		}
		b.Accounts = append(b.Accounts, ul)
	}
	return b, nil
}

// Stop ends the bridge and its test accounts.
func (b *Bridge) Stop() { b.stop(b.Bridge) }
