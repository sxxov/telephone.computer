package core

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"time"

	"maunium.net/go/mautrix/bridgev2"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/doorbell"
	"telephone.computer/shared/sensitive"
)

// probe proves a login's connection alive by a round trip to its network, for WhatsApp a keepalive IQ: the one thing a
// network package adds to the lifecycle (RFC 5.6). It fails when the login is not connected, and returns by the time
// ctx ends, whatever the network does: Foreground waits for every probe, so one that outlives ctx holds Foreground past
// probeDeadline.
type probe func(ctx context.Context, login *bridgev2.UserLogin) error

const (
	// probeDeadline bounds Foreground's probes (RFC 5.6): a half-open socket answers nothing, and is reset after it.
	probeDeadline = 3 * time.Second
	// backgroundGrace is the longest the connections outlive Background, so a quick return to the app keeps them (RFC
	// 5.6). The OS's deadline cuts it shorter.
	backgroundGrace = 30 * time.Second
	// refreshFor is how long a refresh, a Wake with no doorbell, keeps every login connected (RFC 5.6), as bridgev2's
	// RunOnce does without a login, and how long a doorbell keeps its login connected when the login's connector has
	// no background sync, as RunOnce's fallback does. The OS's deadline cuts it shorter.
	refreshFor = 20 * time.Second
	// deadlineMargin is how long before the OS's deadline Background and Wake answer, so the OS never suspends the core
	// mid-call.
	deadlineMargin = time.Second
)

var (
	// errForeground ends a Background or Wake, waiting for its turn or running, when the app comes to the foreground.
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
	// connected is set while every login's client is connected: from the Foreground or refresh that connects them
	// until the Background, Wake or Close that disconnects them.
	connected bool
	// offline is set while the OS reports no usable network.
	offline bool
	// uploads is the foreground's upload loop, from the Foreground that starts it until the Background or Close that
	// stops it; nil while none runs.
	uploads *uploading
	// passes counts the Wakes whose pass of the memory windows runs after their turn, so Close waits them out. A Wake
	// adds itself while it has the turn, and Close waits while it has it, so neither runs while the other does.
	passes sync.WaitGroup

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

// Foreground ends every Background and Wake sent before it. It starts the upload loop of the memory windows, which
// runs until the next Background (Sync.Run). It connects every login if they are not connected; otherwise it probes
// every login at once, each within probeDeadline, and resets every connection at once if a probe fails or runs out. It
// returns once every probe has passed or the reset is done. While the OS reports no network it probes nothing:
// NetworkChanged resets the connections once the network returns.
func (c *Core) Foreground(ctx context.Context, _ *corev1.ForegroundRequest) (*corev1.ForegroundResponse, error) {
	c.sent(ctx, true)
	c.enter(context.Background())
	defer c.leave()
	c.life.foreground = true
	c.startUploads(ctx)
	switch {
	case !c.life.connected:
		c.life.connected = true
		// A connection lives, and reconnects, on its own after Foreground answers, so it keeps ctx's values alone.
		c.connect(context.WithoutCancel(ctx))
	case !c.life.offline && c.anyProbeFails(ctx):
		c.bridge.ResetNetworkConnections()
	}
	return &corev1.ForegroundResponse{}, nil
}

// anyProbeFails probes every login at once, each within probeDeadline, and reports whether one failed or ran out. The
// first failure ends the other probes, since the reset that follows replaces every connection. With no bridge there is
// no login, so none fails.
func (c *Core) anyProbeFails(ctx context.Context) bool {
	ctx, cancel := context.WithTimeout(ctx, probeDeadline)
	defer cancel()
	var failed atomic.Bool
	c.eachLogin(func(ul *bridgev2.UserLogin) {
		if c.probe(ctx, ul) != nil {
			failed.Store(true)
			cancel()
		}
	})
	return failed.Load()
}

// Background first stops the upload loop of the memory windows, waiting for it until deadlineMargin before the
// request's deadline: away from the foreground a suspended app plans nothing, and a Wake uploads instead. Then it
// keeps the connections for its grace, backgroundGrace, ending by then too, so a quick return to the app keeps them;
// then it disconnects every login and returns. A missing deadline reads as 1970, as Wake's does, so a Background
// without one disconnects at once. Foreground ends the grace early, and the connections stay; a Background sent
// before the latest Foreground does nothing, as does one whose deadline passes while it waits for its turn. The
// outbox's flush, the background uploader that takes pending windows, and the gate that holds SQLite transactions
// until the next Foreground or Wake, are not built.
func (c *Core) Background(ctx context.Context, req *corev1.BackgroundRequest) (*corev1.BackgroundResponse, error) {
	ctx, end := c.preemptible(ctx, c.sent(ctx, false), req.GetDeadline().AsTime().Add(-deadlineMargin))
	defer end()
	if !c.enter(ctx) {
		return &corev1.BackgroundResponse{}, nil
	}
	defer c.leave()
	if c.foregrounded(ctx) {
		return &corev1.BackgroundResponse{}, nil
	}
	c.life.foreground = false
	c.stopUploads(ctx)
	if c.life.connected {
		c.hold(ctx, backgroundGrace)
	}
	return &corev1.BackgroundResponse{}, nil
}

// Wake runs one bounded pass while the app is away, and returns deadlineMargin before the request's deadline at the
// latest. A doorbell runs the background sync of the one login it names, with the doorbell, or connects that login for
// refreshFor when its connector has no background sync (pass), and runs nothing when it names no login the core
// knows: running another login would show its network that the two accounts are linked. A refresh, which has no
// doorbell, connects every login for refreshFor and then disconnects them; it runs no background sync, which would
// read a doorbell. In the foreground Wake does nothing. Outside it the core trusts no connection, since its timers
// stop while the OS suspends it, so a login still marked connected is disconnected first: a connected client refuses
// to connect again. Once that is done, Wake gives the turn back and runs one pass of the memory windows in the time
// left: it plans what arrived and uploads what is due, with no live upload waiting for its summary. The pass calls the
// host and our server, so it runs outside the turn, and no lifecycle call waits on them. Foreground ends a pass at
// once, and a refresh's connections stay. A Wake sent before the latest Foreground does nothing, as does one whose
// deadline has passed, or passes while it waits for its turn; a missing deadline reads as 1970. The notification pass
// is not built.
func (c *Core) Wake(ctx context.Context, req *corev1.WakeRequest) (*corev1.WakeResponse, error) {
	ctx, end := c.preemptible(ctx, c.sent(ctx, false), req.GetDeadline().AsTime().Add(-deadlineMargin))
	defer end()
	synced, woke := c.woken(ctx, sensitive.NewIdentifier(req.GetDoorbell()))
	if !woke {
		return &corev1.WakeResponse{}, nil
	}
	defer c.life.passes.Done()
	// What arrived before a background sync failed is planned and uploaded all the same.
	if err := errors.Join(synced, c.uploadPass(ctx)); err != nil {
		return nil, err
	}
	return &corev1.WakeResponse{}, nil
}

// woken is Wake's turn: it takes the turn, and reports whether the Wake runs, which it counts in passes for the pass
// that follows the turn, with the background sync's failure, if its doorbell's login had one. A refresh, which has no
// doorbell, connects every login for refreshFor and then disconnects them.
func (c *Core) woken(ctx context.Context, payload sensitive.Identifier) (synced error, woke bool) {
	if !c.enter(ctx) {
		return nil, false
	}
	defer c.leave()
	if c.life.foreground || c.ended(ctx) != nil {
		return nil, false
	}
	if c.life.connected {
		c.disconnect()
	}
	c.life.passes.Add(1)
	login, params, err := doorbell.Decode(payload)
	if err != nil {
		return err, true
	}
	if params == nil {
		c.life.connected = true
		// The connections end when hold disconnects them, so they keep ctx's values alone.
		c.connect(context.WithoutCancel(ctx))
		c.hold(ctx, refreshFor)
		return nil, true
	}
	if ul := c.login(login); ul != nil {
		return pass(ctx, ul, params), true
	}
	return nil, true
}

// login finds a login by its push reference, or returns nil.
func (c *Core) login(reference string) *bridgev2.UserLogin {
	if c.named == nil || reference == "" {
		return nil
	}
	return c.named(reference)
}

// pass runs ul's background sync within ctx, with the doorbell that named ul as its RawData, as bridgev2's RunOnce
// runs a login's. A connector with no background sync has its login connected for at most refreshFor instead, as
// RunOnce's fallback does, and then disconnected, even when a Foreground ends the pass: that Foreground then connects
// every login.
func pass(ctx context.Context, ul *bridgev2.UserLogin, params *bridgev2.ConnectBackgroundParams) error {
	ctx = ul.Log.WithContext(ctx)
	client, ok := ul.Client.(bridgev2.BackgroundSyncingNetworkAPI)
	if !ok {
		ul.Client.Connect(context.WithoutCancel(ctx))
		held, cancel := context.WithTimeout(ctx, refreshFor)
		defer cancel()
		<-held.Done()
		ul.Client.Disconnect()
		return nil
	}
	// A pass that ran out of time did what it could, and the next catches up the rest.
	if client.ConnectBackground(ctx, params) != nil && ctx.Err() == nil {
		return errPass
	}
	return nil
}

// hold keeps the connections for at most d, ending when ctx does, then disconnects every login, unless the app came to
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

// NetworkChanged records the device's connectivity. Back online in the foreground, it resets every connection at once,
// since a connection made on the old network is dead, and kicks the upload loop: each window a failed upload holds
// back uploads at once.
func (c *Core) NetworkChanged(_ context.Context, req *corev1.NetworkChangedRequest,
) (*corev1.NetworkChangedResponse, error) {
	c.enter(context.Background())
	defer c.leave()
	c.life.offline = !req.GetOnline()
	if req.GetOnline() && c.life.foreground {
		if c.bridge != nil {
			c.bridge.ResetNetworkConnections()
		}
		c.kickUploads()
	}
	return &corev1.NetworkChangedResponse{}, nil
}

// Close ends the core: it stops the upload loop and waits for it, and for each Wake's pass, which its deadline bounds;
// disconnects the logins; and closes core.sqlite, so a test leaves nothing running. The core takes no call after it.
func (c *Core) Close() error {
	c.enter(context.Background())
	defer c.leave()
	c.stopUploads(context.Background())
	c.life.passes.Wait()
	if c.life.connected {
		c.disconnect()
	}
	if s := c.store.Swap(nil); s != nil {
		return s.Close()
	}
	return nil
}

// connect connects every login's client, as bridgev2's StartLogins does, but starts no backfill queue: StartLogins
// starts another on every call. The caller has the turn.
func (c *Core) connect(ctx context.Context) {
	c.eachLogin(func(ul *bridgev2.UserLogin) { ul.Client.Connect(ul.Log.WithContext(ctx)) })
}

// disconnect disconnects every login's client. It calls the client, never UserLogin.Disconnect, which disconnects a
// login once in its life, so the next Background would leave it connected. The caller has the turn.
func (c *Core) disconnect() {
	c.life.connected = false
	c.eachLogin(func(ul *bridgev2.UserLogin) { ul.Client.Disconnect() })
}

// eachLogin runs fn on every login at once, and returns when every run has. With no bridge there is no login.
func (c *Core) eachLogin(fn func(*bridgev2.UserLogin)) {
	if c.bridge == nil {
		return
	}
	var wg sync.WaitGroup
	for _, ul := range c.bridge.GetAllCachedUserLogins() {
		wg.Go(func() { fn(ul) })
	}
	wg.Wait()
}
