package core

import (
	"context"
	"errors"
	"fmt"
	"slices"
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
}

func newLink(c conn) *link { return &link{start: time.Now(), conn: c} }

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
func (l *link) ConnectBackground(ctx context.Context) error {
	l.mu.Lock()
	l.record("background")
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

// started is a core with links, as the bridge will give it.
func started(links ...*link) *Core {
	c := New(nil)
	c.links = func() []Link {
		ls := make([]Link, len(links))
		for i, l := range links {
			ls[i] = l
		}
		return ls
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

// The replay's claim at L1: Foreground probes every login at once, a dead connection is replaced at once, and a
// half-open one, which never answers, is replaced when the probe's 3 s run out. Foreground answers then.
func TestForegroundReplacesAHalfOpenConnectionWithin3s(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		live, dead, half := newLink(alive), newLink(closed), newLink(halfOpen)
		c := started(live, dead, half)
		begin := time.Now()
		if _, err := c.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		if took := time.Since(begin); took != probeDeadline {
			t.Errorf("Foreground answered after %s; want %s", took, probeDeadline)
		}
		expect(t, "foreground", map[*link][]string{
			live: {"probe@0s"},
			dead: {"probe@0s", "disconnect@0s", "connect@0s"},
			half: {"probe@0s", "disconnect@3s", "connect@3s"},
		})
	})
}

// A quick return to the app keeps the connections; a longer absence closes them when the grace period ends, and the
// next Foreground reconnects them.
func TestTheConnectionsOutliveBackgroundForTheGracePeriodAlone(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		l := newLink(closed)
		c := started(l)
		foreground := func() {
			if _, err := c.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
				t.Fatal(err)
			}
		}
		background := func() {
			if _, err := c.Background(t.Context(), &corev1.BackgroundRequest{}); err != nil {
				t.Fatal(err)
			}
		}
		foreground()
		background()
		time.Sleep(backgroundGrace - time.Second)
		foreground()
		expect(t, "back within the grace period", map[*link][]string{
			l: {"probe@0s", "disconnect@0s", "connect@0s", "probe@29s"},
		})

		background()
		time.Sleep(backgroundGrace)
		synctest.Wait()
		expect(t, "away past the grace period", map[*link][]string{l: {"disconnect@59s"}})
		foreground()
		expect(t, "back after it", map[*link][]string{l: {"probe@59s", "disconnect@59s", "connect@59s"}})
		if err := c.Close(); err != nil {
			t.Fatal(err)
		}
		expect(t, "closed", map[*link][]string{l: {"disconnect@59s"}})
	})
}

// A connection made on the old network is dead, so back online in the foreground the core reconnects every login at
// once. Offline, and in the background, it waits; Foreground while offline probes nothing.
func TestNetworkChangedReconnectsInTheForegroundOnceBackOnline(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		l := newLink(alive)
		c := started(l)
		network := func(online bool) {
			if _, err := c.NetworkChanged(t.Context(), &corev1.NetworkChangedRequest{Online: online}); err != nil {
				t.Fatal(err)
			}
		}
		network(false)
		if _, err := c.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		expect(t, "offline", map[*link][]string{l: nil})
		network(true)
		expect(t, "back online", map[*link][]string{l: {"disconnect@0s", "connect@0s"}})
		if _, err := c.Background(t.Context(), &corev1.BackgroundRequest{}); err != nil {
			t.Fatal(err)
		}
		network(true)
		expect(t, "back online in the background", map[*link][]string{l: nil})
		if err := c.Close(); err != nil {
			t.Fatal(err)
		}
	})
}

// A push's Wake runs each login's background pass, and returns a second before the OS's deadline at the latest. In the
// foreground it has nothing to do, and a Foreground ends a running pass at once rather than wait it out.
func TestWakeCatchesUpBeforeItsDeadlineAndYieldsToForeground(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		l := newLink(closed)
		c := started(l)
		wake := func() {
			req := &corev1.WakeRequest{
				Reason:   corev1.WakeReason_WAKE_REASON_PUSH,
				Deadline: timestamppb.New(time.Now().Add(30 * time.Second)),
			}
			if _, err := c.Wake(t.Context(), req); err != nil {
				t.Error(err)
			}
		}
		wake()
		expect(t, "a wake", map[*link][]string{l: {"background@0s", "background ended@29s"}})

		go wake()
		time.Sleep(5 * time.Second)
		if _, err := c.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		expect(t, "a wake the app interrupts", map[*link][]string{
			l: {"background@29s", "background ended@34s", "probe@34s", "disconnect@34s", "connect@34s"},
		})
		wake()
		expect(t, "a wake in the foreground", map[*link][]string{l: nil})
		if err := c.Close(); err != nil {
			t.Fatal(err)
		}
	})
}

// A pass that fails, rather than running out of time, fails the Wake, so the adapter sees it; the others still run.
func TestWakeFailsWithAPassThatFailed(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		broken, l := newLink(closed), newLink(closed)
		broken.broken = errors.New("logged out")
		c := started(broken, l)
		req := &corev1.WakeRequest{
			Reason:   corev1.WakeReason_WAKE_REASON_REFRESH,
			Deadline: timestamppb.New(time.Now().Add(10 * time.Second)),
		}
		if _, err := c.Wake(t.Context(), req); err == nil || !errors.Is(err, broken.broken) {
			t.Errorf("Wake = %v; want the failed pass's error", err)
		}
		expect(t, "a wake", map[*link][]string{
			broken: {"background@0s"},
			l:      {"background@0s", "background ended@9s"},
		})
	})
}
