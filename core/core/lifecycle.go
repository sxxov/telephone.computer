package core

import (
	"context"
	"errors"
	"sync"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// Link stands in for bridgev2's own calls until the core imports bridgev2 (RFC §5.6); nothing new calls it. It is one
// login's connection to its network, as the lifecycle drives it: bridgev2's NetworkAPI, with a probe.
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
	// ctx ends (bridgev2's BackgroundSyncingNetworkAPI). doorbell, exactly as the OS delivered it, is its
	// ConnectBackgroundParams' RawData, and ExtraData stays empty.
	ConnectBackground(ctx context.Context, doorbell string) error
}

const (
	// probeDeadline bounds Foreground's probes (RFC 5.6): a half-open socket answers nothing, and is replaced after it.
	probeDeadline = 3 * time.Second
	// backgroundGrace is the longest the connections outlive Background, so a quick return to the app keeps them (RFC
	// 5.6). The OS's deadline cuts it shorter.
	backgroundGrace = 30 * time.Second
	// refreshFor is how long a refresh, a Wake with no doorbell, keeps every login connected (RFC 5.6), as bridgev2's
	// RunOnce does without a login. The OS's deadline cuts it shorter.
	refreshFor = 20 * time.Second
	// deadlineMargin is how long before the OS's deadline Background and Wake answer, so the OS never suspends the core
	// mid-call.
	deadlineMargin = time.Second
)

var (
	// errForeground ends a Background or Wake, waiting for its turn or running, when the app comes to the front.
	errForeground = errors.New("the app came to the foreground")
	// errPass is Wake's failure when a login's background sync failed rather than ran out of time. It carries none of
	// the connector's text, which may name accounts.
	errPass = errors.New("wake: a login's background sync failed")
)

// lifecycle is the core's state between the OS's lifecycle calls. A call has the turn for its whole run, so the core
// runs one at a time.
type lifecycle struct {
	// turn holds a token while a lifecycle call runs. Foreground, NetworkChanged and Close wait for it as long as it
	// takes; Background and Wake only until their deadline, or until a Foreground the app sent after them ends them.
	// It is a channel, not a mutex, so a call can stop waiting, and a synctest bubble sees the wait.
	turn chan struct{}
	// foreground is set from Foreground until Background.
	foreground bool
	// connected is set while the links are connected: from the Foreground or refresh that connects them until the
	// Background, Wake or Close that disconnects them.
	connected bool
	// offline is set while the OS reports no usable network.
	offline bool

	// sent guards what a Foreground changes as the app sends it, before it waits for its turn.
	sent struct {
		sync.Mutex
		// foregrounds counts the Foregrounds the app has sent. A Background or Wake sent before the latest ends at
		// once, whenever it runs.
		foregrounds uint64
		// stops ends each Background and Wake that waits for its turn or runs, keyed by the context it ends.
		stops map[context.Context]context.CancelCauseFunc
	}
}

// sentKey keys a lifecycle call's context with the count of Foregrounds the app had sent when it sent the call, its
// own included.
type sentKey struct{}

// Sent counts a call as the app sends it, before the call runs on a goroutine of its own, and returns the context to
// run it in. core/api calls it as the app sends each call. The lifecycle orders its calls by it, not by when each gets
// its turn: a Foreground ends every Background and Wake sent before it, waiting or running, even one that runs after
// it. A call made without Sent counts as sent when it starts.
func (c *Core) Sent(ctx context.Context, method string) context.Context {
	switch method {
	case corev1.LifecycleServiceForegroundProcedure,
		corev1.LifecycleServiceBackgroundProcedure,
		corev1.LifecycleServiceWakeProcedure:
		return context.WithValue(ctx, sentKey{}, c.count(method == corev1.LifecycleServiceForegroundProcedure))
	}
	return ctx
}

// sent is the count of Foregrounds the app had sent when it sent the call ctx runs, its own included: as Sent counted
// it, or counted now for a call made without Sent.
func (c *Core) sent(ctx context.Context, foreground bool) uint64 {
	if n, ok := ctx.Value(sentKey{}).(uint64); ok {
		return n
	}
	return c.count(foreground)
}

// count counts a lifecycle call the app sends now, and returns the count of Foregrounds sent so far. A Foreground ends
// every Background and Wake sent before it, waiting for its turn or running, before it returns, so Foreground never
// waits one out. It ends them under the lock that ended reads under, so none that takes the turn meanwhile runs.
func (c *Core) count(foreground bool) uint64 {
	c.life.sent.Lock()
	defer c.life.sent.Unlock()
	if foreground {
		c.life.sent.foregrounds++
		for _, stop := range c.life.sent.stops {
			stop(errForeground)
		}
	}
	return c.life.sent.foregrounds
}

// enter waits for the turn until ctx ends, and reports whether it took it. A free turn is taken even once ctx has
// ended, so a Background whose deadline has passed still disconnects. Under a ctx that never ends it waits as long as
// it takes.
func (c *Core) enter(ctx context.Context) bool {
	select {
	case c.life.turn <- struct{}{}:
		return true
	default:
	}
	select {
	case c.life.turn <- struct{}{}:
		return true
	case <-ctx.Done():
		return false
	}
}

// leave gives the turn back.
func (c *Core) leave() { <-c.life.turn }

// Foreground ends every Background and Wake sent before it. It connects every link if they are not connected; otherwise
// it probes every link at once, each within probeDeadline, and replaces each connection whose probe fails or runs out.
// It returns once every probe has passed or its replacement has begun. While the OS reports no network it probes
// nothing: NetworkChanged replaces the connections once the network returns.
func (c *Core) Foreground(ctx context.Context, _ *corev1.ForegroundRequest) (*corev1.ForegroundResponse, error) {
	c.sent(ctx, true)
	c.enter(context.Background())
	defer c.leave()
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

// Background keeps the connections for its grace, backgroundGrace, ending deadlineMargin before the request's deadline,
// so a quick return to the app keeps them; then it disconnects every link and returns. With no deadline, as on
// Android, it keeps the whole grace. Foreground ends the grace early, and the connections stay; a Background sent
// before the latest Foreground does nothing, as does one whose deadline passes while it waits for its turn. The
// outbox's flush, and the gate that holds SQLite transactions until the next Foreground or Wake, are not built.
func (c *Core) Background(ctx context.Context, req *corev1.BackgroundRequest) (*corev1.BackgroundResponse, error) {
	until := time.Now().Add(backgroundGrace)
	if req.GetDeadline() != nil {
		until = req.GetDeadline().AsTime().Add(-deadlineMargin)
	}
	ctx, end := c.preemptible(ctx, c.sent(ctx, false), until)
	defer end()
	if !c.enter(ctx) {
		return &corev1.BackgroundResponse{}, nil
	}
	defer c.leave()
	if c.foregrounded(ctx) {
		return &corev1.BackgroundResponse{}, nil
	}
	c.life.foreground = false
	if c.life.connected {
		c.hold(ctx, backgroundGrace)
	}
	return &corev1.BackgroundResponse{}, nil
}

// Wake runs one bounded pass while the app is away, and returns deadlineMargin before the request's deadline at the
// latest. A doorbell runs the background sync of the one login it names, with the doorbell, and nothing when it names
// no login the core knows: running another login would show its network that the two accounts are linked. A refresh,
// which has no doorbell, connects every link for refreshFor and then disconnects them; it runs no background sync,
// which would read a doorbell. In the foreground Wake does nothing. Outside it the core trusts no connection, since
// its timers stop while the OS suspends it, so a link still marked connected is disconnected first. Foreground ends a
// pass at once, and a refresh's connections stay. A Wake sent before the latest Foreground does nothing, as does one
// whose deadline has passed, or passes while it waits for its turn; a missing deadline reads as 1970. The notification
// pass and the memory windows are not built.
func (c *Core) Wake(ctx context.Context, req *corev1.WakeRequest) (*corev1.WakeResponse, error) {
	ctx, end := c.preemptible(ctx, c.sent(ctx, false), req.GetDeadline().AsTime().Add(-deadlineMargin))
	defer end()
	if !c.enter(ctx) {
		return &corev1.WakeResponse{}, nil
	}
	defer c.leave()
	if c.life.foreground || c.ended(ctx) != nil {
		return &corev1.WakeResponse{}, nil
	}
	if c.life.connected {
		c.disconnect()
	}
	doorbell := req.GetDoorbell()
	if doorbell == "" {
		c.life.connected = true
		// The connections end when hold disconnects them, so they keep ctx's values alone.
		live := context.WithoutCancel(ctx)
		c.eachLink(func(l Link) { l.Connect(live) })
		c.hold(ctx, refreshFor)
		return &corev1.WakeResponse{}, nil
	}
	l := c.login(doorbell)
	// A pass that ran out of time did what it could, and the next catches up the rest.
	if l != nil && l.ConnectBackground(ctx, doorbell) != nil && ctx.Err() == nil {
		return nil, errPass
	}
	return &corev1.WakeResponse{}, nil
}

// login is the link of the login doorbell names, or nil.
func (c *Core) login(doorbell string) Link {
	if c.named == nil {
		return nil
	}
	return c.named(doorbell)
}

// hold keeps the connections for at most d, ending when ctx does, then disconnects every link, unless the app came to
// the foreground: then the connections stay. The caller has the turn.
func (c *Core) hold(ctx context.Context, d time.Duration) {
	held, cancel := context.WithTimeout(ctx, d)
	defer cancel()
	<-held.Done()
	if !c.foregrounded(ctx) {
		c.disconnect()
	}
}

// ended is why the call ctx runs has ended, or nil while it runs; preemptible made ctx. It waits out a Foreground that
// is ending calls: one Foreground ends first can hand the turn to one it has yet to end, and this is how the call that
// takes it finds out.
func (c *Core) ended(ctx context.Context) error {
	c.life.sent.Lock()
	defer c.life.sent.Unlock()
	return context.Cause(ctx)
}

// foregrounded reports whether a Foreground ended the call ctx runs, as ended reads it.
func (c *Core) foregrounded(ctx context.Context) bool { return errors.Is(c.ended(ctx), errForeground) }

// preemptible bounds ctx by until, and lets a Foreground end it with errForeground, while the call waits for its turn
// or runs: at once when the app sent a Foreground after it sent this call, of which sent is the count. The caller calls
// end once its run is over.
func (c *Core) preemptible(ctx context.Context, sent uint64, until time.Time) (_ context.Context, end func()) {
	ctx, cancel := context.WithDeadline(ctx, until)
	ctx, stop := context.WithCancelCause(ctx)
	c.life.sent.Lock()
	defer c.life.sent.Unlock()
	if c.life.sent.foregrounds > sent {
		stop(errForeground)
	} else {
		c.life.sent.stops[ctx] = stop
	}
	return ctx, func() {
		c.life.sent.Lock()
		delete(c.life.sent.stops, ctx)
		c.life.sent.Unlock()
		stop(nil)
		cancel()
	}
}

// NetworkChanged records the device's connectivity. Back online in the foreground, it replaces every connection at
// once, since a connection made on the old network is dead.
func (c *Core) NetworkChanged(ctx context.Context, req *corev1.NetworkChangedRequest,
) (*corev1.NetworkChangedResponse, error) {
	c.enter(context.Background())
	defer c.leave()
	c.life.offline = !req.GetOnline()
	if req.GetOnline() && c.life.foreground {
		c.eachLink(reconnect(ctx))
	}
	return &corev1.NetworkChangedResponse{}, nil
}

// Close ends the core: it disconnects the links and closes core.sqlite, so a test leaves nothing running. The core
// takes no call after it.
func (c *Core) Close() error {
	c.enter(context.Background())
	defer c.leave()
	if c.life.connected {
		c.disconnect()
	}
	if s := c.store.Swap(nil); s != nil {
		return s.Close()
	}
	return nil
}

// disconnect disconnects every link. The caller has the turn.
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
