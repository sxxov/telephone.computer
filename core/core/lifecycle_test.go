package core

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// conn is what a fake link's probe meets.
type conn int

const (
	alive    conn = iota // the network answers at once
	closed               // there is no connection: the probe fails at once
	halfOpen             // the socket looks open and nothing answers, as after the OS suspended the app
)

// link is a Link over a connection the test sets. It records each call with the bubble's time since the test began,
// so a test reads exactly when the core acted.
type link struct {
	mu    sync.Mutex
	start time.Time
	conn  conn
	calls []string
	// broken, when set, fails ConnectBackground at once.
	broken error
	// raw is the doorbell the last ConnectBackground took.
	raw string
}

func newLink(c conn) *link { return &link{start: time.Now(), conn: c} }

// doorbell is the doorbell that names l, as the core decodes it.
func (l *link) doorbell() string { return fmt.Sprintf("a doorbell for %p", l) }

func (l *link) set(to conn) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.conn = to
}

func (l *link) record(call string) {
	l.calls = append(l.calls, fmt.Sprintf("%s@%s", call, time.Since(l.start)))
}

func (l *link) Connect(context.Context) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.record("connect")
	l.conn = alive
}

func (l *link) Disconnect() {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.record("disconnect")
	l.conn = closed
}

func (l *link) Probe(ctx context.Context) error {
	l.mu.Lock()
	l.record("probe")
	c := l.conn
	l.mu.Unlock()
	switch c {
	case alive:
		return nil
	case closed:
		return errors.New("not connected")
	case halfOpen:
		<-ctx.Done()
	}
	return ctx.Err()
}

// ConnectBackground runs until ctx ends, as a pass that has more to catch up on than time to do it, unless the link is
// broken.
func (l *link) ConnectBackground(ctx context.Context, doorbell string) error {
	l.mu.Lock()
	l.record("background")
	l.raw = doorbell
	broken := l.broken
	l.mu.Unlock()
	if broken != nil {
		return broken
	}
	<-ctx.Done()
	l.mu.Lock()
	defer l.mu.Unlock()
	l.record("background ended")
	return ctx.Err()
}

// took returns the calls l recorded since the last took.
func (l *link) took() []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	calls := l.calls
	l.calls = nil
	return calls
}

// started is a core with links, as the bridge will give it, which knows each link's doorbell.
func started(links ...*link) *Core {
	c := New(nil)
	c.links = func() []Link {
		ls := make([]Link, len(links))
		for i, l := range links {
			ls[i] = l
		}
		return ls
	}
	c.named = func(doorbell string) Link {
		for _, l := range links {
			if l.doorbell() == doorbell {
				return l
			}
		}
		return nil
	}
	return c
}

// expect fails the test unless each link recorded exactly its calls since the last expect. Its message names the step.
func expect(t *testing.T, step string, want map[*link][]string) {
	for l, calls := range want {
		if got := l.took(); !slices.Equal(got, calls) {
			t.Errorf("%s: calls %q; want %q", step, got, calls)
		}
	}
}

// in is a deadline d from now.
func in(d time.Duration) *timestamppb.Timestamp { return timestamppb.New(time.Now().Add(d)) }

func foreground(t *testing.T, c *Core) {
	if _, err := c.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
		t.Fatal(err)
	}
}

func background(t *testing.T, c *Core, deadline time.Duration) {
	if _, err := c.Background(t.Context(), &corev1.BackgroundRequest{Deadline: in(deadline)}); err != nil {
		t.Error(err)
	}
}

func wake(t *testing.T, c *Core, doorbell string, deadline time.Duration) {
	if _, err := c.Wake(t.Context(), &corev1.WakeRequest{Deadline: in(deadline), Doorbell: doorbell}); err != nil {
		t.Error(err)
	}
}

// The replay's claim at L1: Foreground probes every login at once, a dead connection is replaced at once, and a
// half-open one, which never answers, is replaced when probeDeadline runs out. Foreground answers then.
func TestForegroundReplacesAHalfOpenConnectionWhenItsProbeRunsOut(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		live, dead, half := newLink(closed), newLink(closed), newLink(closed)
		c := started(live, dead, half)
		foreground(t, c)
		expect(t, "the first foreground", map[*link][]string{
			live: {"connect@0s"}, dead: {"connect@0s"}, half: {"connect@0s"},
		})

		dead.set(closed)
		half.set(halfOpen)
		begin := time.Now()
		foreground(t, c)
		if took := time.Since(begin); took != probeDeadline {
			t.Errorf("Foreground answered after %s; want %s", took, probeDeadline)
		}
		expect(t, "a dead and a half-open connection", map[*link][]string{
			live: {"probe@0s"},
			dead: {"probe@0s", "disconnect@0s", "connect@0s"},
			half: {"probe@0s", "disconnect@3s", "connect@3s"},
		})
	})
}

// Background keeps the connections for backgroundGrace, or until deadlineMargin before its deadline, then disconnects
// every login and answers. A Foreground during the grace ends it, and the connections stay.
func TestBackgroundDisconnectsBeforeItAnswersUnlessForegroundComes(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		l := newLink(closed)
		c := started(l)
		foreground(t, c)
		background(t, c, time.Minute)
		expect(t, "away for long", map[*link][]string{l: {"connect@0s", "disconnect@30s"}})

		foreground(t, c)
		background(t, c, 10*time.Second)
		expect(t, "a deadline inside the grace", map[*link][]string{l: {"connect@30s", "disconnect@39s"}})

		foreground(t, c)
		go background(t, c, time.Minute)
		time.Sleep(5 * time.Second)
		foreground(t, c)
		synctest.Wait()
		expect(t, "back within the grace", map[*link][]string{l: {"connect@39s", "probe@44s"}})
		if err := c.Close(); err != nil {
			t.Fatal(err)
		}
		expect(t, "closed", map[*link][]string{l: {"disconnect@44s"}})
	})
}

// The systems debugger's case: the app goes to the background and its socket goes half-open while the OS sleeps the
// device. Outside the foreground the core trusts no connection, so a refresh connects afresh.
func TestARefreshConnectsWhateverTheSocketSeemed(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		l := newLink(closed)
		c := started(l)
		foreground(t, c)
		background(t, c, 10*time.Second)
		time.Sleep(10 * time.Second)
		l.set(halfOpen)
		wake(t, c, "", 10*time.Second)
		expect(t, "a refresh", map[*link][]string{
			l: {"connect@0s", "disconnect@9s", "connect@19s", "disconnect@28s"},
		})
	})
}

// A refresh has no doorbell, so it runs no login's background sync, which would read one: it connects every login for
// refreshFor, or until deadlineMargin before the OS's deadline, then disconnects them. A Foreground ends it, and the
// connections stay.
func TestARefreshConnectsEveryLoginAndRunsNoBackgroundSync(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		a, b := newLink(closed), newLink(closed)
		c := started(a, b)
		wake(t, c, "", time.Minute)
		expect(t, "a refresh", map[*link][]string{
			a: {"connect@0s", "disconnect@20s"}, b: {"connect@0s", "disconnect@20s"},
		})
		wake(t, c, "", 10*time.Second)
		expect(t, "a refresh near its deadline", map[*link][]string{
			a: {"connect@20s", "disconnect@29s"}, b: {"connect@20s", "disconnect@29s"},
		})
		go wake(t, c, "", time.Minute)
		time.Sleep(5 * time.Second)
		foreground(t, c)
		expect(t, "a refresh the app interrupts", map[*link][]string{
			a: {"connect@29s", "probe@34s"}, b: {"connect@29s", "probe@34s"},
		})
		if err := c.Close(); err != nil {
			t.Fatal(err)
		}
	})
}

// A doorbell names one login, and Wake runs that login's background sync alone, with the doorbell exactly as the OS
// delivered it: running another login would show its network that the two accounts are linked. A doorbell that names
// no login the core knows, as every doorbell does while the core registers no push channel, runs nothing, and Wake
// answers at once.
func TestADoorbellWakesOnlyTheLoginItNames(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		a, b := newLink(closed), newLink(closed)
		c := started(a, b)
		wake(t, c, a.doorbell(), 30*time.Second)
		expect(t, "a's doorbell", map[*link][]string{a: {"background@0s", "background ended@29s"}, b: nil})
		if a.raw != a.doorbell() {
			t.Errorf("a's pass took the doorbell %q; want %q", a.raw, a.doorbell())
		}

		begin := time.Now()
		wake(t, c, "a doorbell for a login since removed", 30*time.Second)
		c.named = nil
		wake(t, c, a.doorbell(), 30*time.Second)
		if took := time.Since(begin); took != 0 {
			t.Errorf("doorbells for no login answered after %s; want at once", took)
		}
		expect(t, "doorbells for no login", map[*link][]string{a: nil, b: nil})
	})
}

// A doorbell's Wake returns deadlineMargin before the OS's deadline at the latest. In the foreground it does nothing,
// and a Foreground ends a running pass at once rather than wait it out.
func TestWakeCatchesUpBeforeItsDeadlineAndYieldsToForeground(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		l := newLink(closed)
		c := started(l)
		wake(t, c, l.doorbell(), 30*time.Second)
		expect(t, "a wake", map[*link][]string{l: {"background@0s", "background ended@29s"}})

		go wake(t, c, l.doorbell(), 30*time.Second)
		time.Sleep(5 * time.Second)
		foreground(t, c)
		expect(t, "a wake the app interrupts", map[*link][]string{
			l: {"background@29s", "background ended@34s", "connect@34s"},
		})
		wake(t, c, l.doorbell(), 30*time.Second)
		expect(t, "a wake in the foreground", map[*link][]string{l: nil})
		if err := c.Close(); err != nil {
			t.Fatal(err)
		}
	})
}

// A pass that fails, rather than running out of time, fails the Wake, so the adapter sees it. The error is the core's
// own: the connector's text may name accounts.
func TestWakeFailsWithAPassThatFailed(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		broken := newLink(closed)
		broken.broken = errors.New("logged out of 15551234567@s.whatsapp.net")
		c := started(broken)
		req := &corev1.WakeRequest{Deadline: in(10 * time.Second), Doorbell: broken.doorbell()}
		_, err := c.Wake(t.Context(), req)
		if !errors.Is(err, errPass) || strings.Contains(err.Error(), "15551234567") {
			t.Errorf("Wake = %v; want errPass, without the connector's text", err)
		}
		expect(t, "a wake", map[*link][]string{broken: {"background@0s"}})
	})
}

// The adapter sends Foreground at once, and each call runs on a goroutine of its own, so a Background the adapter sent
// first can reach the core after the Foreground. The order the adapter sent them in decides, not the scheduler: that
// Background does nothing, and the app in the foreground keeps its connections and its foreground.
func TestTheOrderTheAppSentCallsInDecidesNotTheScheduler(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		l := newLink(closed)
		c := started(l)
		foreground(t, c)
		away := c.Sent(t.Context(), corev1.LifecycleServiceBackgroundProcedure)
		back := c.Sent(t.Context(), corev1.LifecycleServiceForegroundProcedure)
		if _, err := c.Foreground(back, &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		begin := time.Now()
		if _, err := c.Background(away, &corev1.BackgroundRequest{Deadline: in(time.Minute)}); err != nil {
			t.Fatal(err)
		}
		if took := time.Since(begin); took != 0 {
			t.Errorf("the Background sent first answered after %s; want at once", took)
		}
		wake(t, c, l.doorbell(), time.Minute)
		expect(t, "a Background that reached the core after the Foreground sent after it", map[*link][]string{
			l: {"connect@0s", "probe@0s"},
		})
		if err := c.Close(); err != nil {
			t.Fatal(err)
		}
	})
}

// A connection made on the old network is dead, so back online in the foreground the core replaces every connection at
// once. Offline, Foreground connects but probes nothing; in the background, the core waits.
func TestNetworkChangedReconnectsInTheForegroundOnceBackOnline(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		l := newLink(closed)
		c := started(l)
		network := func(online bool) {
			if _, err := c.NetworkChanged(t.Context(), &corev1.NetworkChangedRequest{Online: online}); err != nil {
				t.Fatal(err)
			}
		}
		network(false)
		foreground(t, c)
		foreground(t, c)
		expect(t, "offline", map[*link][]string{l: {"connect@0s"}})
		network(true)
		expect(t, "back online", map[*link][]string{l: {"disconnect@0s", "connect@0s"}})
		background(t, c, 0)
		network(true)
		expect(t, "back online in the background", map[*link][]string{l: {"disconnect@0s"}})
		if err := c.Close(); err != nil {
			t.Fatal(err)
		}
	})
}
