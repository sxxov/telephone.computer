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

	"telephone.computer/core/harness/phone"
)

// connects records when an account's whatsmeow client connects, from a start the case sets.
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
// to an account's connection: whatsmeow's ResetConnection replaces an open socket at once. A client the lifecycle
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
