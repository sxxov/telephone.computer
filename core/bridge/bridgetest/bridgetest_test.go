package bridgetest_test

import (
	"context"
	"io"
	"slices"
	"sync"
	"testing"
	"testing/synctest"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"

	"telephone.computer/core/bridge"
	"telephone.computer/core/bridge/bridgetest"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/logging"
)

// client is a login's client that records the calls bridgev2 makes of it. Any other call reaches the nil NetworkAPI
// it embeds, and panics.
type client struct {
	bridgev2.NetworkAPI
	mu    sync.Mutex
	calls []string
}

func (c *client) record(call string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.calls = append(c.calls, call)
}

func (c *client) made() []string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return slices.Clone(c.calls)
}

func (c *client) Connect(context.Context) { c.record("connect") }

func (c *client) Disconnect() { c.record("disconnect") }

// Start starts bridgev2's own Bridge with a login per entry, each with the client the network made for it, and
// connects none. A reset reaches the network's Reset, and Stop disconnects each login and leaves nothing running: the
// bubble ends only once every goroutine the bridge started has.
func TestABridgeStartsWithItsLoginsUnconnectedAndStopsWhole(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		clients := map[string]*client{"a": {}, "b": {}}
		var resets int
		network := &bridgetest.Network{ID: "testnet",
			Client: func(ul *bridgev2.UserLogin) bridgev2.NetworkAPI { return clients[string(ul.ID)] },
			Reset:  func(*bridgev2.Bridge) { resets++ }}
		br, err := bridge.Build(templates.Empty.Open(t), bridgetest.NoMatrix{}, network, nil, logging.New(io.Discard))
		if err != nil {
			t.Fatal(err)
		}
		b, err := bridgetest.Start(t.Context(), br, bridge.Stop, "@user:example.com",
			database.UserLogin{ID: "a"}, database.UserLogin{ID: "b"})
		if err != nil {
			t.Fatal(err)
		}
		for i, id := range []string{"a", "b"} {
			if ul := b.Logins[i]; ul.ID != networkid.UserLoginID(id) || ul.Client != bridgev2.NetworkAPI(clients[id]) {
				t.Errorf("login %d is %q with client %p; want %q with %p", i, ul.ID, ul.Client, id, clients[id])
			}
		}
		b.ResetNetworkConnections()
		b.Stop()
		if resets != 1 {
			t.Errorf("the network reset %d times; want once", resets)
		}
		for id, c := range clients {
			if got := c.made(); !slices.Equal(got, []string{"disconnect"}) {
				t.Errorf("login %s's client took %q; want one disconnect", id, got)
			}
		}
	})
}
