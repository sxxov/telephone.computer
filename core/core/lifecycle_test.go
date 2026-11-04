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
	"telephone.computer/shared/logtest"
)

// conn is what a fake link's probe meets.
type conn int

const (
	alive    conn = iota // the network answers at once
	closed               // there is no connection: the probe fails at once
	halfOpen             // the socket looks open and nothing answers, as after the OS suspended the app
)

// link is a Link over a connection the test sets. It records each call with the bubble's time since the case began,
// so a case reads exactly when the core acted.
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

// made returns the calls l recorded.
func (l *link) made() []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.calls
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

// in is a deadline d from now.
func in(d time.Duration) *timestamppb.Timestamp { return timestamppb.New(time.Now().Add(d)) }

// step is one thing the app, the OS or the network does to a core with links a and b.
type step func(c *Core, a, b *link) error

func foreground(c *Core, _, _ *link) error {
	_, err := c.Foreground(context.Background(), &corev1.ForegroundRequest{})
	return err
}

// background sends Background with a deadline d from now.
func background(d time.Duration) step {
	return func(c *Core, _, _ *link) error {
		_, err := c.Background(context.Background(), &corev1.BackgroundRequest{Deadline: in(d)})
		return err
	}
}

func wake(c *Core, doorbell string, d time.Duration) error {
	_, err := c.Wake(context.Background(), &corev1.WakeRequest{Deadline: in(d), Doorbell: doorbell})
	return err
}

// ring sends Wake with the doorbell that names a, and a deadline d from now.
func ring(d time.Duration) step {
	return func(c *Core, a, _ *link) error { return wake(c, a.doorbell(), d) }
}

// refresh sends Wake with no doorbell, and a deadline d from now.
func refresh(d time.Duration) step {
	return func(c *Core, _, _ *link) error { return wake(c, "", d) }
}

// network reports the device's connectivity.
func network(online bool) step {
	return func(c *Core, _, _ *link) error {
		_, err := c.NetworkChanged(context.Background(), &corev1.NetworkChangedRequest{Online: online})
		return err
	}
}

// meet sets what a's and b's probes meet.
func meet(toA, toB conn) step {
	return func(_ *Core, a, b *link) error {
		a.set(toA)
		b.set(toB)
		return nil
	}
}

// takes runs s, and fails unless s answered after d.
func takes(d time.Duration, s step) step {
	return func(c *Core, a, b *link) error {
		begin := time.Now()
		err := s(c, a, b)
		if took := time.Since(begin); took != d {
			err = errors.Join(err, fmt.Errorf("a call answered after %s; want %s", took, d))
		}
		return err
	}
}

// scenario is one case of the lifecycle, on a core whose links a and b start disconnected. Its steps run in order.
// Then each meanwhile call runs on a goroutine of its own, as the app's binding runs each call, once the one before it
// waits; 5 s later the then steps run in order, and the case waits for every meanwhile call to end. took is how long
// all that takes, and a and b are the calls each link made, timed from the start.
type scenario struct {
	steps, meanwhile, then []step
	took                   time.Duration
	a, b                   []string
}

// differs returns how a and b's calls, and took, differ from what s says, or nil.
func (s scenario) differs(took time.Duration, a, b *link) error {
	var errs []error
	if took != s.took {
		errs = append(errs, fmt.Errorf("the calls took %s; want %s", took, s.took))
	}
	if got := a.made(); !slices.Equal(got, s.a) {
		errs = append(errs, fmt.Errorf("a's calls %q; want %q", got, s.a))
	}
	if got := b.made(); !slices.Equal(got, s.b) {
		errs = append(errs, fmt.Errorf("b's calls %q; want %q", got, s.b))
	}
	return errors.Join(errs...)
}

// Each case sends lifecycle calls to a core whose two logins start disconnected, and says how long the calls take and
// what each login did, and when.
func TestEachLifecycleCallDrivesTheLogins(t *testing.T) {
	t.Parallel()
	for name, s := range scenarios {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				a, b := newLink(closed), newLink(closed)
				c := started(a, b)
				begin := time.Now()
				var errs []error
				for _, run := range s.steps {
					errs = append(errs, run(c, a, b))
				}
				done := make(chan error, len(s.meanwhile))
				for _, run := range s.meanwhile {
					go func() { done <- run(c, a, b) }()
					synctest.Wait()
				}
				if len(s.meanwhile) > 0 {
					time.Sleep(5 * time.Second)
				}
				for _, run := range s.then {
					errs = append(errs, run(c, a, b))
				}
				for range s.meanwhile {
					errs = append(errs, <-done)
				}
				errs = append(errs, s.differs(time.Since(begin), a, b), c.Close())
				if err := errors.Join(errs...); err != nil {
					t.Error(err)
				}
			})
		})
	}
}

var scenarios = map[string]scenario{
	"Foreground connects every login": {
		steps: []step{foreground},
		a:     []string{"connect@0s"}, b: []string{"connect@0s"},
	},
	"Foreground probes each live connection and keeps it": {
		steps: []step{foreground, foreground},
		a:     []string{"connect@0s", "probe@0s"}, b: []string{"connect@0s", "probe@0s"},
	},
	// The replay's claim at L1.
	"Foreground replaces a dead connection at once, and a half-open one once probeDeadline runs out": {
		steps: []step{foreground, meet(closed, halfOpen), foreground},
		took:  3 * time.Second,
		a:     []string{"connect@0s", "probe@0s", "disconnect@0s", "connect@0s"},
		b:     []string{"connect@0s", "probe@0s", "disconnect@3s", "connect@3s"},
	},
	"Background keeps the connections for backgroundGrace, then disconnects every login and answers": {
		steps: []step{foreground, background(time.Minute)},
		took:  30 * time.Second,
		a:     []string{"connect@0s", "disconnect@30s"}, b: []string{"connect@0s", "disconnect@30s"},
	},
	"Background answers deadlineMargin before a deadline within its grace, disconnected": {
		steps: []step{foreground, background(10 * time.Second)},
		took:  9 * time.Second,
		a:     []string{"connect@0s", "disconnect@9s"}, b: []string{"connect@0s", "disconnect@9s"},
	},
	"Foreground ends Background's grace, and the connections stay": {
		steps: []step{foreground}, meanwhile: []step{background(time.Minute)}, then: []step{foreground},
		took: 5 * time.Second,
		a:    []string{"connect@0s", "probe@5s"}, b: []string{"connect@0s", "probe@5s"},
	},
	// The adapter sends Foreground at once, and each call runs on a goroutine of its own, so a Background sent first
	// can reach the core after the Foreground. The order the adapter sent them in decides, not the scheduler: the
	// app stays in the foreground, connected, and a doorbell then runs no background pass.
	"a Background sent before a Foreground that runs first does nothing": {
		steps: []step{foreground, func(c *Core, _, _ *link) error {
			away := c.Sent(context.Background(), corev1.LifecycleServiceBackgroundProcedure)
			back := c.Sent(context.Background(), corev1.LifecycleServiceForegroundProcedure)
			if _, err := c.Foreground(back, &corev1.ForegroundRequest{}); err != nil {
				return err
			}
			_, err := c.Background(away, &corev1.BackgroundRequest{Deadline: in(time.Minute)})
			return err
		}, ring(time.Minute)},
		a: []string{"connect@0s", "probe@0s"}, b: []string{"connect@0s", "probe@0s"},
	},
	// Running another login would show its network that the two accounts are linked.
	"a doorbell runs the pass of the login it names alone, with the doorbell as the OS delivered it": {
		steps: []step{ring(30 * time.Second), func(_ *Core, a, _ *link) error {
			if a.raw != a.doorbell() {
				return fmt.Errorf("a's pass took the doorbell %q; want %q", a.raw, a.doorbell())
			}
			return nil
		}},
		took: 29 * time.Second,
		a:    []string{"background@0s", "background ended@29s"},
	},
	"a doorbell that names no login the core knows runs nothing and answers at once": {
		steps: []step{func(c *Core, _, _ *link) error {
			return wake(c, "a doorbell for a login since removed", 30*time.Second)
		}},
	},
	"no doorbell names a login while the core registers no push channel": {
		steps: []step{func(c *Core, _, _ *link) error {
			c.named = nil
			return nil
		}, ring(30 * time.Second)},
	},
	// The adapter sees a pass that failed, rather than ran out of time. The error is the core's own: the connector's
	// text may name accounts.
	"a pass that fails fails the Wake, with none of the connector's text": {
		steps: []step{func(c *Core, a, _ *link) error {
			a.broken = errors.New("logged out of " + logtest.Sentinel)
			err := wake(c, a.doorbell(), 10*time.Second)
			if !errors.Is(err, errPass) {
				return fmt.Errorf("Wake = %v; want errPass", err)
			}
			if form, ok := logtest.Holds(err.Error()); ok {
				return fmt.Errorf("Wake's error holds the connector's text, %s", form)
			}
			return nil
		}},
		a: []string{"background@0s"},
	},
	"a refresh connects every login for refreshFor, and runs no background pass": {
		steps: []step{refresh(time.Minute)},
		took:  20 * time.Second,
		a:     []string{"connect@0s", "disconnect@20s"}, b: []string{"connect@0s", "disconnect@20s"},
	},
	"a refresh answers deadlineMargin before a near deadline, disconnected": {
		steps: []step{refresh(10 * time.Second)},
		took:  9 * time.Second,
		a:     []string{"connect@0s", "disconnect@9s"}, b: []string{"connect@0s", "disconnect@9s"},
	},
	// The systems debugger's case: the sockets go half-open while the OS sleeps the device. Outside the foreground
	// the core trusts no connection.
	"a refresh connects afresh, whatever the sockets seemed": {
		steps: []step{foreground, background(10 * time.Second), meet(halfOpen, halfOpen), refresh(10 * time.Second)},
		took:  18 * time.Second,
		a:     []string{"connect@0s", "disconnect@9s", "connect@9s", "disconnect@18s"},
		b:     []string{"connect@0s", "disconnect@9s", "connect@9s", "disconnect@18s"},
	},
	"Wake does nothing in the foreground": {
		steps: []step{foreground, ring(30 * time.Second), refresh(30 * time.Second)},
		a:     []string{"connect@0s"}, b: []string{"connect@0s"},
	},
	"Foreground ends a doorbell's pass at once": {
		meanwhile: []step{ring(30 * time.Second)}, then: []step{foreground},
		took: 5 * time.Second,
		a:    []string{"background@0s", "background ended@5s", "connect@5s"}, b: []string{"connect@5s"},
	},
	"Foreground ends a refresh, and the connections stay": {
		meanwhile: []step{refresh(time.Minute)}, then: []step{foreground},
		took: 5 * time.Second,
		a:    []string{"connect@0s", "probe@5s"}, b: []string{"connect@0s", "probe@5s"},
	},
	// The systems re-check's case, common on Android: the user leaves the app, and a reply's doorbell arrives within
	// the grace. A Wake waits for its turn only until its deadline.
	"a doorbell sent during Background's grace answers by its deadline, having run nothing, and the grace goes on": {
		steps:     []step{foreground},
		meanwhile: []step{background(time.Minute)},
		then:      []step{takes(9*time.Second, ring(10*time.Second))},
		took:      30 * time.Second,
		a:         []string{"connect@0s", "disconnect@30s"}, b: []string{"connect@0s", "disconnect@30s"},
	},
	"a doorbell sent during a refresh answers by its deadline, having run nothing": {
		meanwhile: []step{refresh(time.Minute)},
		then:      []step{takes(9*time.Second, ring(10*time.Second))},
		took:      20 * time.Second,
		a:         []string{"connect@0s", "disconnect@20s"}, b: []string{"connect@0s", "disconnect@20s"},
	},
	"a doorbell sent during a refresh runs once the refresh ends, when its deadline allows": {
		meanwhile: []step{refresh(time.Minute)},
		then:      []step{takes(59*time.Second, ring(time.Minute))},
		took:      64 * time.Second,
		a:         []string{"connect@0s", "disconnect@20s", "background@20s", "background ended@1m4s"},
		b:         []string{"connect@0s", "disconnect@20s"},
	},
	"Foreground ends a Wake waiting for its turn, and the refresh it waits behind": {
		meanwhile: []step{refresh(time.Minute), takes(5*time.Second, ring(time.Minute))},
		then:      []step{foreground},
		took:      5 * time.Second,
		a:         []string{"connect@0s", "probe@5s"}, b: []string{"connect@0s", "probe@5s"},
	},
	// Go reads a missing Timestamp as 1970.
	"a refresh whose deadline has passed touches no login": {
		steps: []step{refresh(-time.Second)},
	},
	"a Wake with no deadline does nothing": {
		steps: []step{func(c *Core, a, _ *link) error {
			_, refreshed := c.Wake(context.Background(), &corev1.WakeRequest{})
			_, rung := c.Wake(context.Background(), &corev1.WakeRequest{Doorbell: a.doorbell()})
			return errors.Join(refreshed, rung)
		}},
	},
	// Every adapter sends one, so a Background without one fails safe.
	"a Background without a deadline disconnects at once": {
		steps: []step{foreground, func(c *Core, _, _ *link) error {
			_, err := c.Background(context.Background(), &corev1.BackgroundRequest{})
			return err
		}},
		a: []string{"connect@0s", "disconnect@0s"}, b: []string{"connect@0s", "disconnect@0s"},
	},
	// A free turn is taken even once the deadline has passed.
	"Background whose deadline has passed still disconnects, at once": {
		steps: []step{foreground, background(-time.Second)},
		a:     []string{"connect@0s", "disconnect@0s"}, b: []string{"connect@0s", "disconnect@0s"},
	},
	// A connection made on the old network is dead.
	"back online in the foreground, every connection is replaced at once": {
		steps: []step{foreground, network(true)},
		a:     []string{"connect@0s", "disconnect@0s", "connect@0s"},
		b:     []string{"connect@0s", "disconnect@0s", "connect@0s"},
	},
	"back online in the background, the core waits": {
		steps: []step{foreground, background(0), network(true)},
		a:     []string{"connect@0s", "disconnect@0s"}, b: []string{"connect@0s", "disconnect@0s"},
	},
	"offline, Foreground connects but probes nothing": {
		steps: []step{network(false), foreground, foreground},
		a:     []string{"connect@0s"}, b: []string{"connect@0s"},
	},
}
