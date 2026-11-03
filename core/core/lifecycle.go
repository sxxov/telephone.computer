package core

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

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
	// probeDeadline bounds Foreground's probe (RFC 5.6): a half-open socket answers nothing, and is replaced after it.
	probeDeadline = 3 * time.Second
	// backgroundGrace is how long the connections outlive Background, so a quick return to the app keeps them. RFC
	// 5.6 names no length; on iOS the app is suspended first.
	backgroundGrace = 30 * time.Second
	// wakeMargin is how long before the OS's deadline Wake returns, so the OS never suspends the core mid-pass.
	wakeMargin = time.Second
)

// errForeground ends a Wake pass when the app comes to the front, whose Foreground connects for good.
var errForeground = errors.New("the app came to the foreground")

// lifecycle is the core's state between the OS's lifecycle calls. Each call holds mu for its whole run, so the core
// runs one at a time, and the grace period's end holds it too.
type lifecycle struct {
	mu sync.Mutex
	// foreground is set from Foreground until Background.
	foreground bool
	// connected is set while the links stay connected: from Foreground until the grace period after Background ends.
	connected bool
	// offline is set while the OS reports no usable network.
	offline bool
	// grace ends the connections once the grace period after Background passes; nil when none is pending.
	grace *time.Timer

	// wake guards the running Wake pass's cancel, which Foreground calls before it waits for mu.
	wake struct {
		sync.Mutex
		cancel    context.CancelCauseFunc
		preempted bool // a Foreground is waiting for mu, so a Wake pass that starts now ends at once
	}
}

// Foreground ends any Wake pass and any grace period, then probes every link at once, each with a deadline of 3 s, and
// reconnects each link whose probe fails or runs out. It returns when every probe has passed or its reconnect has
// begun. While the OS reports no network it probes nothing: NetworkChanged reconnects once the network returns.
func (c *Core) Foreground(ctx context.Context, _ *corev1.ForegroundRequest) (*corev1.ForegroundResponse, error) {
	c.preemptWake()
	c.life.mu.Lock()
	defer c.life.mu.Unlock()
	c.life.wake.Lock()
	c.life.wake.preempted = false
	c.life.wake.Unlock()

	c.endGrace()
	c.life.foreground, c.life.connected = true, true
	if c.life.offline {
		return &corev1.ForegroundResponse{}, nil
	}
	replace := reconnect(ctx)
	c.eachLink(func(l Link) {
		if probe(ctx, l) != nil {
			replace(l)
		}
	})
	return &corev1.ForegroundResponse{}, nil
}

// probe runs l's probe with probeDeadline, returning when the deadline passes even if the probe has not.
func probe(ctx context.Context, l Link) error {
	ctx, cancel := context.WithTimeout(ctx, probeDeadline)
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- l.Probe(ctx) }()
	select {
	case err := <-done:
		return err
	case <-ctx.Done():
		return context.Cause(ctx)
	}
}

// Background starts the grace period, after which the links disconnect unless Foreground comes first, and returns.
// The outbox and its flush are not built.
func (c *Core) Background(context.Context, *corev1.BackgroundRequest) (*corev1.BackgroundResponse, error) {
	c.life.mu.Lock()
	defer c.life.mu.Unlock()
	c.life.foreground = false
	if c.life.connected && c.life.grace == nil {
		var grace *time.Timer
		grace = time.AfterFunc(backgroundGrace, func() {
			c.life.mu.Lock()
			defer c.life.mu.Unlock()
			if c.life.grace != grace {
				return // Foreground or Close ended this grace period while it ran out
			}
			c.life.grace, c.life.connected = nil, false
			c.eachLink(Link.Disconnect)
		})
		c.life.grace = grace
	}
	return &corev1.BackgroundResponse{}, nil
}

// endGrace cancels a pending grace period, keeping the connections. The caller holds mu.
func (c *Core) endGrace() {
	if c.life.grace != nil {
		c.life.grace.Stop()
		c.life.grace = nil
	}
}

// Wake runs every link's background pass at once, and returns a second before the request's deadline at the latest.
// While the links are connected, in the foreground or the grace period after it, it has nothing to do. Foreground ends
// a pass at once. The notification pass and the memory windows are not built.
func (c *Core) Wake(ctx context.Context, req *corev1.WakeRequest) (*corev1.WakeResponse, error) {
	c.life.mu.Lock()
	defer c.life.mu.Unlock()
	if c.life.connected {
		return &corev1.WakeResponse{}, nil
	}
	ctx, cancel := context.WithDeadline(ctx, req.GetDeadline().AsTime().Add(-wakeMargin))
	defer cancel()
	ctx, stop := context.WithCancelCause(ctx)
	defer stop(nil)
	c.life.wake.Lock()
	if c.life.wake.preempted {
		stop(errForeground)
	}
	c.life.wake.cancel = stop
	c.life.wake.Unlock()
	defer func() {
		c.life.wake.Lock()
		c.life.wake.cancel = nil
		c.life.wake.Unlock()
	}()
	var mu sync.Mutex
	var errs []error
	c.eachLink(func(l Link) {
		// A pass that ran out of time did what it could, and the next catches up the rest.
		if err := l.ConnectBackground(ctx); err != nil && ctx.Err() == nil {
			mu.Lock()
			errs = append(errs, err)
			mu.Unlock()
		}
	})
	if err := errors.Join(errs...); err != nil {
		return nil, fmt.Errorf("wake: %w", err)
	}
	return &corev1.WakeResponse{}, nil
}

// preemptWake ends the running Wake pass, or one about to start, so Foreground never waits out a pass.
func (c *Core) preemptWake() {
	c.life.wake.Lock()
	defer c.life.wake.Unlock()
	c.life.wake.preempted = true
	if c.life.wake.cancel != nil {
		c.life.wake.cancel(errForeground)
	}
}

// NetworkChanged records the device's connectivity. Back online in the foreground, it reconnects every link at once,
// since a connection made on the old network is dead.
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
	c.endGrace()
	if c.life.connected {
		c.life.connected = false
		c.eachLink(Link.Disconnect)
	}
	if s := c.store.Swap(nil); s != nil {
		return s.Close()
	}
	return nil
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
