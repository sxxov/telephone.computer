package core

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// Link is one login's connection to its network, as the lifecycle drives it: bridgev2's NetworkAPI, with a probe.
type Link interface {
	// Connect starts connecting and returns; the connection then lives, and reconnects, on its own (bridgev2's
	// NetworkAPI.Connect). ctx carries values only: Disconnect ends the connection.
	Connect(ctx context.Context)
	// Disconnect closes the connection, if there is one.
	Disconnect()
	// Probe proves the connection alive by a round trip to the network, for WhatsApp a keepalive IQ. It fails when the
	// link is not connected, and returns when the network answers or ctx ends.
	Probe(ctx context.Context) error
	// ConnectBackground connects, waits for what arrived while the app was away, and disconnects, returning by the time
	// ctx ends (bridgev2's BackgroundSyncingNetworkAPI).
	ConnectBackground(ctx context.Context) error
}

const (
	// probeDeadline bounds Foreground's probes (RFC 5.6): a half-open socket answers nothing, and is replaced after it.
	probeDeadline = 3 * time.Second
	// backgroundGrace is the longest the connections outlive Background, so a quick return to the app keeps them (RFC
	// 5.6). The OS's deadline cuts it shorter.
	backgroundGrace = 30 * time.Second
	// deadlineMargin is how long before the OS's deadline Background and Wake answer, so the OS never suspends the core
	// mid-call.
	deadlineMargin = time.Second
)

var (
	// errForeground ends a running Background or Wake when the app comes to the front.
	errForeground = errors.New("the app came to the foreground")
	// errPass is Wake's failure when a login's background sync failed rather than ran out of time. It carries none of
	// the connector's text, which may name accounts.
	errPass = errors.New("wake: a login's background sync failed")
)

// lifecycle is the core's state between the OS's lifecycle calls. Each call holds mu for its whole run, so the core
// runs one at a time.
type lifecycle struct {
	mu sync.Mutex
	// foreground is set from Foreground until Background.
	foreground bool
	// connected is set while the links are connected: from the Foreground that connects them until the Background,
	// Wake or Close that disconnects them.
	connected bool
	// offline is set while the OS reports no usable network.
	offline bool

	// running guards the cancel of the running Background or Wake, which Foreground calls before it waits for mu.
	running struct {
		sync.Mutex
		cancel    context.CancelCauseFunc
		preempted bool // a Foreground is waiting for mu, so a Background or Wake that starts now ends at once
	}
}

// Foreground ends a running Background or Wake. It connects every link if they are not connected; otherwise it probes
// every link at once, each within 3 s, and replaces each connection whose probe fails or runs out. It returns once
// every probe has passed or its replacement has begun. While the OS reports no network it probes nothing:
// NetworkChanged replaces the connections once the network returns.
func (c *Core) Foreground(ctx context.Context, _ *corev1.ForegroundRequest) (*corev1.ForegroundResponse, error) {
	c.preempt()
	c.life.mu.Lock()
	defer c.life.mu.Unlock()
	c.life.running.Lock()
	c.life.running.preempted = false
	c.life.running.Unlock()

	c.life.foreground = true
	switch {
	case !c.life.connected:
		c.life.connected = true
		// A connection lives, and reconnects, on its own after Foreground answers, so it keeps ctx's values alone.
		ctx = context.WithoutCancel(ctx)
		c.eachLink(func(l Link) { l.Connect(ctx) })
	case !c.life.offline:
		replace := reconnect(ctx)
		c.eachLink(func(l Link) {
			if probe(ctx, l) != nil {
				replace(l)
			}
		})
	}
	return &corev1.ForegroundResponse{}, nil
}

// probe runs l's probe within probeDeadline. A probe honours ctx, so it returns by then.
func probe(ctx context.Context, l Link) error {
	ctx, cancel := context.WithTimeout(ctx, probeDeadline)
	defer cancel()
	return l.Probe(ctx)
}

// Background keeps the connections for a grace of at most 30 s, ending a second before the request's deadline, so a
// quick return to the app keeps them; then it disconnects every link and returns. Foreground ends the grace early,
// and the connections stay. The outbox's flush, and the gate that holds SQLite transactions until the next Foreground
// or Wake, are not built.
func (c *Core) Background(ctx context.Context, req *corev1.BackgroundRequest) (*corev1.BackgroundResponse, error) {
	c.life.mu.Lock()
	defer c.life.mu.Unlock()
	c.life.foreground = false
	if !c.life.connected {
		return &corev1.BackgroundResponse{}, nil
	}
	ctx, end := c.preemptible(ctx, req.GetDeadline())
	defer end()
	grace, cancel := context.WithTimeout(ctx, backgroundGrace)
	defer cancel()
	<-grace.Done()
	if !errors.Is(context.Cause(ctx), errForeground) {
		c.disconnect()
	}
	return &corev1.BackgroundResponse{}, nil
}

// Wake runs every link's background pass at once, and returns a second before the request's deadline at the latest.
// In the foreground it does nothing. Outside it the core trusts no connection, since its timers stop while the OS
// suspends it, so a link still marked connected is disconnected first. Foreground ends a pass at once. The
// notification pass and the memory windows are not built.
func (c *Core) Wake(ctx context.Context, req *corev1.WakeRequest) (*corev1.WakeResponse, error) {
	c.life.mu.Lock()
	defer c.life.mu.Unlock()
	if c.life.foreground {
		return &corev1.WakeResponse{}, nil
	}
	if c.life.connected {
		c.disconnect()
	}
	ctx, end := c.preemptible(ctx, req.GetDeadline())
	defer end()
	var failed atomic.Bool
	c.eachLink(func(l Link) {
		// A pass that ran out of time did what it could, and the next catches up the rest.
		if l.ConnectBackground(ctx) != nil && ctx.Err() == nil {
			failed.Store(true)
		}
	})
	if failed.Load() {
		return nil, errPass
	}
	return &corev1.WakeResponse{}, nil
}

// preemptible bounds ctx by deadline, less deadlineMargin, and lets Foreground end it with errForeground. The caller
// holds mu, and calls end once its run is over.
func (c *Core) preemptible(ctx context.Context, deadline *timestamppb.Timestamp) (_ context.Context, end func()) {
	ctx, cancel := context.WithDeadline(ctx, deadline.AsTime().Add(-deadlineMargin))
	ctx, stop := context.WithCancelCause(ctx)
	c.life.running.Lock()
	defer c.life.running.Unlock()
	if c.life.running.preempted {
		stop(errForeground)
	}
	c.life.running.cancel = stop
	return ctx, func() {
		c.life.running.Lock()
		c.life.running.cancel = nil
		c.life.running.Unlock()
		stop(nil)
		cancel()
	}
}

// preempt ends the running Background or Wake, or one about to start, so Foreground never waits one out.
func (c *Core) preempt() {
	c.life.running.Lock()
	defer c.life.running.Unlock()
	c.life.running.preempted = true
	if c.life.running.cancel != nil {
		c.life.running.cancel(errForeground)
	}
}

// NetworkChanged records the device's connectivity. Back online in the foreground, it replaces every connection at
// once, since a connection made on the old network is dead.
func (c *Core) NetworkChanged(ctx context.Context, req *corev1.NetworkChangedRequest,
) (*corev1.NetworkChangedResponse, error) {
	c.life.mu.Lock()
	defer c.life.mu.Unlock()
	c.life.offline = !req.GetOnline()
	if req.GetOnline() && c.life.foreground {
		c.eachLink(reconnect(ctx))
	}
	return &corev1.NetworkChangedResponse{}, nil
}

// Close ends the core: it disconnects the links and closes core.sqlite, so a test leaves nothing running. The core
// takes no call after it.
func (c *Core) Close() error {
	c.life.mu.Lock()
	defer c.life.mu.Unlock()
	if c.life.connected {
		c.disconnect()
	}
	if s := c.store.Swap(nil); s != nil {
		return s.Close()
	}
	return nil
}

// disconnect disconnects every link. The caller holds mu.
func (c *Core) disconnect() {
	c.life.connected = false
	c.eachLink(Link.Disconnect)
}

// eachLink runs fn on every link at once, and returns when every run has.
func (c *Core) eachLink(fn func(Link)) {
	if c.links == nil {
		return
	}
	var wg sync.WaitGroup
	for _, l := range c.links() {
		wg.Go(func() { fn(l) })
	}
	wg.Wait()
}

// reconnect replaces a link's connection with a new one, made with ctx's values but not its end.
func reconnect(ctx context.Context) func(Link) {
	ctx = context.WithoutCancel(ctx)
	return func(l Link) {
		l.Disconnect()
		l.Connect(ctx)
	}
}
