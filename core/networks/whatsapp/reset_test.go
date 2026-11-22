package whatsapp_test

import (
	"slices"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/whatsmeow/types/events"
	"maunium.net/go/mautrix/bridgev2"

	"telephone.computer/core/networks/whatsapp/whatsapptest"
)

// connects records when a login's whatsmeow client connects, from a start the case sets.
type connects struct {
	mu    sync.Mutex
	start time.Time
	at    []time.Duration
}

func (c *connects) handle(evt any) {
	if _, ok := evt.(*events.Connected); ok {
		c.mu.Lock()
		defer c.mu.Unlock()
		c.at = append(c.at, time.Since(c.start))
	}
}

func (c *connects) from(start time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.start, c.at = start, nil
}

func (c *connects) times() []time.Duration {
	c.mu.Lock()
	defer c.mu.Unlock()
	return append([]time.Duration(nil), c.at...)
}

// What WhatsApp's ResetNetworkConnections, which the lifecycle calls when a probe fails or the network returns, does
// to a login's connection: whatsmeow's ResetConnection replaces an open socket at once, and does nothing for a client
// with no socket. A client the lifecycle disconnected stays disconnected; one whose socket the network took is
// reconnected only by whatsmeow's own retries, at their backoff, not by the reset.
func TestWhatsAppsResetReplacesOnlyAnOpenSocket(t *testing.T) {
	for name, test := range map[string]struct {
		before  func(*bridgev2.UserLogin)
		offline time.Duration   // how long the network is away before the reset
		want    []time.Duration // the connects after the reset, within the hour that follows it
	}{
		"an open socket is replaced at once": {want: []time.Duration{0}},
		"a client the lifecycle disconnected stays disconnected": {
			before: func(ul *bridgev2.UserLogin) { ul.Client.Disconnect() }},
		// whatsmeow retries 2 s later each time: at 0, 2, 6, 12, 20, 30, 42, 56 and 72 s after the drop. The network
		// returns, and the reset comes, a minute after it, so the client reconnects at the 72 s try.
		"a client whose socket the network took reconnects at whatsmeow's next retry": {
			offline: time.Minute, want: []time.Duration{12 * time.Second}},
	} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				server := whatsapptest.New(t)
				ul := linked(t, server)
				seen := &connects{}
				ul.Client.(*connector.WhatsAppClient).Client.AddEventHandler(seen.handle)
				if test.before != nil {
					test.before(ul)
				}
				if test.offline > 0 {
					server.SetOffline(true)
					time.Sleep(test.offline)
					server.SetOffline(false)
				}
				synctest.Wait()
				seen.from(time.Now())
				ul.Bridge.ResetNetworkConnections()
				time.Sleep(time.Hour)
				if got := seen.times(); !slices.Equal(got, test.want) {
					t.Errorf("the client connected %v after the reset; want %v", got, test.want)
				}
			})
		})
	}
}
