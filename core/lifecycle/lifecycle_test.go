package lifecycle

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/status"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/backend"
	"telephone.computer/core/harness/network"
	"telephone.computer/core/networks/whatsapp/config"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	coresync "telephone.computer/core/sync"
	"telephone.computer/shared/chime"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sensitive"
)

// conn is what a test client's probe meets.
type conn int

const (
	alive    conn = iota // the network answers at once
	closed               // there is no connection: the probe fails at once
	halfOpen             // the socket looks open and nothing answers, as after the OS suspended the app
)

// client is an account's client as a network connector makes it: bridgev2's NetworkAPI with background sync, over a
// connection the test sets. It records each call with the bubble's time since the case began, so a case reads exactly
// when the core acted. It implements the calls the lifecycle makes; any other reaches the nil NetworkAPI it embeds,
// and panics.
type client struct {
	bridgev2.NetworkAPI
	mu    sync.Mutex
	start time.Time
	conn  conn
	calls []string
	// broken, when set, fails ConnectBackground at once.
	broken error
	// raw is the RawData the last ConnectBackground took.
	raw string
}

var _ bridgev2.BackgroundSyncingNetworkAPI = (*client)(nil)

func newClient(c conn) *client { return &client{start: time.Now(), conn: c} }

func (c *client) pushReference() string { return fmt.Sprintf("account-%p", c) }

// formatDoorbell formats the doorbell that names c's account, as the OS delivers it.
func (c *client) formatDoorbell() string { return formatDoorbellPayload(c.pushReference()) }

func formatDoorbellPayload(reference string) string {
	encoded, err := chime.Encode(&apiv1.Doorbell{Login: reference})
	if err != nil {
		panic(err)
	}
	return formatDoorbellJSON(encoded)
}

func formatDoorbellJSON(encoded string) string {
	return `{` + strconv.Quote(chime.Key) + `:` + strconv.Quote(encoded) + `}`
}

func (c *client) set(to conn) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.conn = to
}

func (c *client) record(call string) { c.calls = append(c.calls, stampCall(call, time.Since(c.start))) }

// stampCall stamps a call as a client records it, made d after the case began.
func stampCall(call string, d time.Duration) string { return call + "@" + d.String() }

func (c *client) Connect(context.Context) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.record("connect")
	c.conn = alive
}

func (c *client) Disconnect() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.record("disconnect")
	c.conn = closed
}

// ConnectBackground runs until ctx ends, as a pass that has more to catch up on than time to do it, unless the client
// is broken.
func (c *client) ConnectBackground(ctx context.Context, params *bridgev2.ConnectBackgroundParams) error {
	c.mu.Lock()
	c.record("background")
	c.raw = string(params.RawData)
	broken := c.broken
	c.mu.Unlock()
	if broken != nil {
		return broken
	}
	<-ctx.Done()
	c.mu.Lock()
	defer c.mu.Unlock()
	c.record("background ended")
	return ctx.Err()
}

// probe is the network package's probe, over this client: it returns when the network answers or ctx ends.
func (c *client) probe(ctx context.Context) error {
	c.mu.Lock()
	c.record("probe")
	conn := c.conn
	c.mu.Unlock()
	switch conn {
	case alive:
		return nil
	case closed:
		return errors.New("not connected")
	case halfOpen:
		<-ctx.Done()
	}
	return ctx.Err()
}

// awaitSlowRedial is the network's wait for a reset's reconnect over this client, whose redial outlasts any bound: it
// fails once within runs out.
func (c *client) awaitSlowRedial(within time.Duration) error {
	c.mu.Lock()
	c.record("await reconnect")
	c.mu.Unlock()
	waited, cancel := context.WithTimeout(context.Background(), within)
	defer cancel()
	<-waited.Done()
	return errors.New("not reconnected")
}

// reset replaces c's connection, as a connector's ResetNetworkConnections does.
func (c *client) reset() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.record("reset")
	c.conn = alive
}

func (c *client) listCalls() []string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.calls
}

// plain is a client whose connector has no background sync: it offers bridgev2's NetworkAPI alone.
type plain struct{ bridgev2.NetworkAPI }

func findClient(ul *bridgev2.UserLogin) *client {
	if p, ok := ul.Client.(plain); ok {
		return p.NetworkAPI.(*client)
	}
	return ul.Client.(*client)
}

// startLifecycle returns a lifecycle that reaches the app through host and our server through transport, whose bridge
// is bridgev2's own under the product's bridge config, over db, with an account per client and the network package's
// probe, and which knows each account's doorbell. The network resets every account's connection itself, as a
// NetworkResettingNetwork does. The lifecycle reaches no Matrix side. Its caller stops the bridge.
func startLifecycle(db *sql.DB, host corev1.PlatformHostService, transport http.RoundTripper, clients ...*client) (
	*Service, *network.Bridge, error,
) {
	byID := map[networkid.UserLoginID]*client{}
	accounts := make([]database.UserLogin, len(clients))
	for i, cl := range clients {
		accounts[i].ID = networkid.UserLoginID(strconv.Itoa(i))
		byID[accounts[i].ID] = cl
	}
	testnet := &network.Connector{ID: "testnet",
		Client: func(ul *bridgev2.UserLogin) bridgev2.NetworkAPI { return byID[ul.ID] },
		Reset: func(br *bridgev2.Bridge) {
			for _, ul := range br.GetAllCachedUserLogins() {
				findClient(ul).reset()
			}
		}}
	built, err := bridge.Build(db, network.NoMatrix{}, testnet, config.BuildBridge(), logging.New(io.Discard))
	if err != nil {
		return nil, nil, err
	}
	br, err := network.Start(context.Background(), built, bridge.Stop, "@user:example.com", accounts...)
	if err != nil {
		return nil, nil, err
	}
	c := New(host, transport, nil, logging.New(io.Discard), nil)
	c.bridge.Store(&loadedBridge{Bridge: br.Bridge})
	c.probe = func(ctx context.Context, ul *bridgev2.UserLogin) error { return findClient(ul).probe(ctx) }
	c.findPushAccount = func(reference string) *bridgev2.UserLogin {
		for _, ul := range br.GetAllCachedUserLogins() {
			if findClient(ul).pushReference() == reference {
				return ul
			}
		}
		return nil
	}
	return c, br, nil
}

func stampDeadline(d time.Duration) *timestamppb.Timestamp { return timestamppb.New(time.Now().Add(d)) }

// deriveLatestAnswer returns when a call whose deadline is d from now answers at the latest: deadlineMargin before it.
func deriveLatestAnswer(d time.Duration) time.Duration { return d - deadlineMargin }

const (
	// near is a deadline the OS gives that comes before backgroundGrace and refreshFor run out.
	near = 10 * time.Second
	// later is how long a scenario's meanwhile calls run before its then steps.
	later = 5 * time.Second
)

// step is one thing the app, the OS or the network does to a core with the accounts of clients a and b.
type step func(c *Service, a, b *client) error

func sendForeground(c *Service, _, _ *client) error {
	_, err := c.Foreground(context.Background(), &corev1.ForegroundRequest{})
	return err
}

func sendBackgroundWithoutDeadline(c *Service, _, _ *client) error {
	_, err := c.Background(context.Background(), &corev1.BackgroundRequest{})
	return err
}

// sendBackground sends Background with a deadline d from now.
func sendBackground(d time.Duration) step {
	return func(c *Service, _, _ *client) error {
		_, err := c.Background(context.Background(), &corev1.BackgroundRequest{Deadline: stampDeadline(d)})
		return err
	}
}

func wake(c *Service, doorbell string, d time.Duration) error {
	_, err := c.Wake(context.Background(), &corev1.WakeRequest{Deadline: stampDeadline(d), Doorbell: doorbell})
	return err
}

// ringDoorbell sends Wake with the doorbell that names a's account, and a deadline d from now.
func ringDoorbell(d time.Duration) step {
	return func(c *Service, a, _ *client) error { return wake(c, a.formatDoorbell(), d) }
}

// sendRefresh sends Wake with no doorbell, and a deadline d from now.
func sendRefresh(d time.Duration) step {
	return func(c *Service, _, _ *client) error { return wake(c, "", d) }
}

func reportConnectivity(online bool) step {
	return func(c *Service, _, _ *client) error {
		_, err := c.NetworkChanged(context.Background(), &corev1.NetworkChangedRequest{Online: online})
		return err
	}
}

func setProbeConns(toA, toB conn) step {
	return func(_ *Service, a, b *client) error {
		a.set(toA)
		b.set(toB)
		return nil
	}
}

// holdOutboxesBehindSlowRedials gives the core a Matrix side that holds each account's sends, so the lifecycle proves
// each new connection before it wakes them, over a network whose redial after a reset outlasts any bound.
func holdOutboxesBehindSlowRedials(c *Service, _, _ *client) error {
	c.matrix.Store(bridge.New(nil, "", logging.New(io.Discard)))
	c.awaitReconnect = func(ul *bridgev2.UserLogin, within time.Duration) error {
		return findClient(ul).awaitSlowRedial(within)
	}
	return nil
}

// disableBackgroundSync gives a's account a connector with no background sync.
func disableBackgroundSync(c *Service, a, _ *client) error {
	for _, ul := range c.bridge.Load().GetAllCachedUserLogins() {
		if ul.Client == bridgev2.NetworkAPI(a) {
			ul.Client = plain{a}
		}
	}
	return nil
}

// failUnknown has a's account report an unknown error, as a connector does for a failure it cannot name.
func failUnknown(c *Service, a, _ *client) error {
	for _, ul := range c.bridge.Load().GetAllCachedUserLogins() {
		if findClient(ul) == a {
			ul.BridgeState.Send(status.BridgeState{StateEvent: status.StateUnknownError})
		}
	}
	return nil
}

// expectAnswerAfter runs s, and fails unless s answered after d.
func expectAnswerAfter(d time.Duration, s step) step {
	return func(c *Service, a, b *client) error {
		begin := time.Now()
		err := s(c, a, b)
		if took := time.Since(begin); took != d {
			err = errors.Join(err, fmt.Errorf("a call answered after %s; want %s", took, d))
		}
		return err
	}
}

// scenario is one case of the lifecycle, on a core whose accounts a and b start disconnected. Its steps run in order.
// Then each meanwhile call runs on a goroutine of its own, as the app's binding runs each call, once the one before it
// waits; later on the then steps run in order, and the case waits for every meanwhile call to end, then idles with no
// call. took is how long all that takes, and a and b are the calls each account's client took, timed from the start.
type scenario struct {
	steps, meanwhile, then []step
	idle                   time.Duration
	took                   time.Duration
	a, b                   []string
}

// diffCalls returns how a and b's calls, and took, differ from what s says, or nil.
func (s scenario) diffCalls(took time.Duration, a, b *client) error {
	var errs []error
	if took != s.took {
		errs = append(errs, fmt.Errorf("the calls took %s; want %s", took, s.took))
	}
	if got := a.listCalls(); !slices.Equal(got, s.a) {
		errs = append(errs, fmt.Errorf("a's calls %q; want %q", got, s.a))
	}
	if got := b.listCalls(); !slices.Equal(got, s.b) {
		errs = append(errs, fmt.Errorf("b's calls %q; want %q", got, s.b))
	}
	return errors.Join(errs...)
}

// Each case sends lifecycle calls to a core whose two accounts start disconnected, and says how long the calls take and
// what each account's client did, and when.
func TestEachLifecycleCallDrivesTheAccounts(t *testing.T) {
	t.Parallel()
	for name, s := range scenarios {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				a, b := newClient(closed), newClient(closed)
				c, br, err := startLifecycle(network.Database.Open(t), app.Host{}.Serve(), nil, a, b)
				if err != nil {
					t.Fatal(err)
				}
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
					time.Sleep(later)
				}
				for _, run := range s.then {
					errs = append(errs, run(c, a, b))
				}
				for range s.meanwhile {
					errs = append(errs, <-done)
				}
				time.Sleep(s.idle)
				// The bridge disconnects every account as it stops, so the calls are read first.
				errs = append(errs, s.diffCalls(time.Since(begin), a, b), c.Close(func() {}))
				br.Stop()
				if err := errors.Join(errs...); err != nil {
					t.Error(err)
				}
			})
		})
	}
}

func TestWakeRejectsMalformedDoorbellsWithoutQuotingThem(t *testing.T) {
	t.Parallel()
	encoded, err := chime.Encode(&apiv1.Doorbell{Login: sink.Sentinel})
	if err != nil {
		t.Fatal(err)
	}
	for name, payload := range map[string]string{
		"invalid JSON":   strings.TrimSuffix(formatDoorbellJSON(encoded), "}"),
		"invalid base64": formatDoorbellJSON(encoded + "!"),
		// Remove one base64 quantum so the protobuf's declared string length exceeds the remaining bytes.
		"invalid protobuf":           formatDoorbellJSON(encoded[:len(encoded)-4]),
		"invalid account characters": formatDoorbellPayload(sink.Sentinel + "!"),
		"account is too long":        formatDoorbellPayload(strings.Repeat("x", apiv1.Doorbell_LoginMaxLen+1)),
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			err := wake(New(nil, nil, nil, logging.New(io.Discard), nil), payload, near)
			if err == nil {
				t.Fatal("Wake accepted a malformed doorbell")
			}
			if got := err.Error(); got != "wake: invalid doorbell" {
				t.Error("Wake did not return the content-free doorbell error")
			}
		})
	}
}

// A challenge doorbell only echoes its challenge, in the foreground and with no deadline too, and takes no turn: it
// answers while another lifecycle call holds the turn, and connects nothing.
func TestAChallengeDoorbellOnlyEchoesItsChallenge(t *testing.T) {
	t.Parallel()
	encoded, err := chime.Encode(&apiv1.Doorbell{Challenge: "c-" + sink.Sentinel})
	if err != nil {
		t.Fatal(err)
	}
	var echoed []int
	c := New(nil, nil, nil, logging.New(io.Discard), func(_ context.Context, challenge sensitive.Secret) error {
		echoed = append(echoed, challenge.CountBytes())
		return nil
	})
	c.foreground = true
	c.turn <- struct{}{}
	if _, err := c.Wake(t.Context(), &corev1.WakeRequest{Doorbell: formatDoorbellJSON(encoded)}); err != nil {
		t.Fatal(err)
	}
	if want := []int{len("c-" + sink.Sentinel)}; !slices.Equal(echoed, want) || c.connected {
		t.Errorf("the Wake echoed challenges of %v bytes, connecting: %t; want %v, and nothing connected", echoed,
			c.connected, want)
	}
}

var scenarios = map[string]scenario{
	"Foreground connects every account": {
		steps: []step{sendForeground},
		a:     []string{"connect@0s"}, b: []string{"connect@0s"},
	},
	"Foreground probes each live connection and keeps it": {
		steps: []step{sendForeground, sendForeground},
		a:     []string{"connect@0s", "probe@0s"}, b: []string{"connect@0s", "probe@0s"},
	},
	"a dead connection fails Foreground's probe at once, and every connection is reset": {
		steps: []step{sendForeground, setProbeConns(closed, alive), sendForeground},
		a:     []string{"connect@0s", "probe@0s", "reset@0s"}, b: []string{"connect@0s", "probe@0s", "reset@0s"},
	},
	// The replay's claim at L1.
	"a half-open connection is reset with every other once probeDeadline runs out": {
		steps: []step{sendForeground, setProbeConns(alive, halfOpen), sendForeground},
		took:  probeDeadline,
		a:     []string{"connect@0s", "probe@0s", stampCall("reset", probeDeadline)},
		b:     []string{"connect@0s", "probe@0s", stampCall("reset", probeDeadline)},
	},
	"a dead connection ends the probe of a half-open one at once": {
		steps: []step{sendForeground, setProbeConns(closed, halfOpen), sendForeground},
		a:     []string{"connect@0s", "probe@0s", "reset@0s"}, b: []string{"connect@0s", "probe@0s", "reset@0s"},
	},
	"Background keeps the connections for backgroundGrace, then disconnects every account and answers": {
		steps: []step{sendForeground, sendBackground(time.Minute)},
		took:  backgroundGrace,
		a:     []string{"connect@0s", stampCall("disconnect", backgroundGrace)},
		b:     []string{"connect@0s", stampCall("disconnect", backgroundGrace)},
	},
	"Background answers deadlineMargin before a deadline within its grace, disconnected": {
		steps: []step{sendForeground, sendBackground(near)},
		took:  deriveLatestAnswer(near),
		a:     []string{"connect@0s", stampCall("disconnect", deriveLatestAnswer(near))},
		b:     []string{"connect@0s", stampCall("disconnect", deriveLatestAnswer(near))},
	},
	// bridgev2 reconnects an account an unknown error left only when unknown_error_auto_reconnect is set, which the
	// product's config leaves unset: an hour on, nothing has reconnected behind the lifecycle.
	"an unknown error, then Background, leaves nothing reconnecting": {
		steps: []step{sendForeground, failUnknown, sendBackground(near)}, idle: time.Hour,
		took: deriveLatestAnswer(near) + time.Hour,
		a:    []string{"connect@0s", stampCall("disconnect", deriveLatestAnswer(near))},
		b:    []string{"connect@0s", stampCall("disconnect", deriveLatestAnswer(near))},
	},
	// bridgev2's UserLogin.Disconnect disconnects an account once in its life.
	"every Background disconnects every account, the second as the first": {
		steps: []step{sendForeground, sendBackground(0), sendForeground, sendBackground(0)},
		a:     []string{"connect@0s", "disconnect@0s", "connect@0s", "disconnect@0s"},
		b:     []string{"connect@0s", "disconnect@0s", "connect@0s", "disconnect@0s"},
	},
	"Foreground ends Background's grace, and the connections stay": {
		steps: []step{sendForeground}, meanwhile: []step{sendBackground(time.Minute)}, then: []step{sendForeground},
		took: later,
		a:    []string{"connect@0s", stampCall("probe", later)}, b: []string{"connect@0s", stampCall("probe", later)},
	},
	// The adapter sends Foreground at once, and each call runs on a goroutine of its own, so a Background sent first can
	// reach the core after the Foreground. The order the adapter sent them in decides, not the scheduler: the app stays in
	// the foreground, connected, and a doorbell then runs no background pass.
	"a Background sent before a Foreground that runs first does nothing": {
		steps: []step{sendForeground, func(c *Service, _, _ *client) error {
			away := c.TrackLifecycleCall(context.Background(), corev1.LifecycleServiceBackgroundProcedure)
			back := c.TrackLifecycleCall(context.Background(), corev1.LifecycleServiceForegroundProcedure)
			if _, err := c.Foreground(back, &corev1.ForegroundRequest{}); err != nil {
				return err
			}
			_, err := c.Background(away, &corev1.BackgroundRequest{Deadline: stampDeadline(time.Minute)})
			return err
		}, ringDoorbell(time.Minute)},
		a: []string{"connect@0s", "probe@0s"}, b: []string{"connect@0s", "probe@0s"},
	},
	// Running another account would show its network that the two accounts are linked. The pass takes nothing of the
	// payload the OS delivered, the doorbell's reference included: its network reads keys of its own push there, as
	// mautrix-whatsapp reads "data", and ours carries nothing of the network's push (RFC §5.6).
	"a doorbell runs the pass of the account it names alone, with nothing of the doorbell": {
		steps: []step{ringDoorbell(time.Minute), func(_ *Service, a, _ *client) error {
			if a.raw != "{}" {
				return fmt.Errorf("a's pass took %q of the doorbell; want an empty object", a.raw)
			}
			return nil
		}},
		took: deriveLatestAnswer(time.Minute),
		a:    []string{"background@0s", stampCall("background ended", deriveLatestAnswer(time.Minute))},
	},
	// mautrix-whatsapp would send a "data" object's "pn" to WhatsApp; keys the OS or a gateway adds stay out as well.
	"a doorbell with keys beside its own still gives the pass nothing of the payload": {
		steps: []step{func(c *Service, a, _ *client) error {
			payload := `{"data":{"pn":` + strconv.Quote(sink.Sentinel) + `},` + a.formatDoorbell()[1:]
			if err := wake(c, payload, time.Minute); err != nil {
				return err
			}
			if a.raw != "{}" {
				return fmt.Errorf("a's pass took %q of the doorbell; want an empty object", a.raw)
			}
			return nil
		}},
		took: deriveLatestAnswer(time.Minute),
		a:    []string{"background@0s", stampCall("background ended", deriveLatestAnswer(time.Minute))},
	},
	"a doorbell that names no account the core knows runs nothing and answers at once": {
		steps: []step{func(c *Service, _, _ *client) error {
			return wake(c, formatDoorbellPayload("account-ref-1"), time.Minute)
		}},
	},
	"a doorbell for the server's own changes runs no account": {
		steps: []step{func(c *Service, _, _ *client) error {
			return wake(c, formatDoorbellPayload(""), time.Minute)
		}},
	},
	"no doorbell names an account while the core registers no push channel": {
		steps: []step{func(c *Service, _, _ *client) error {
			c.findPushAccount = nil
			return nil
		}, ringDoorbell(time.Minute)},
	},
	// The adapter sees a pass that failed, rather than ran out of time. The error is the core's own: the connector's
	// text may name accounts.
	"a pass that fails fails the Wake, with none of the connector's text": {
		steps: []step{func(c *Service, a, _ *client) error {
			a.broken = errors.New("logged out of " + sink.Sentinel)
			err := wake(c, a.formatDoorbell(), near)
			if !errors.Is(err, errBackgroundSync) {
				return fmt.Errorf("Wake = %v; want errBackgroundSync", err)
			}
			if form, ok := sink.FindSentinel(err.Error()); ok {
				return fmt.Errorf("Wake's error holds the connector's text, %s", form)
			}
			return nil
		}},
		a: []string{"background@0s"},
	},
	// As bridgev2's RunOnce falls back.
	"a doorbell connects its account for refreshFor when the connector has no background sync, then disconnects it": {
		steps: []step{disableBackgroundSync, ringDoorbell(time.Minute)},
		took:  refreshFor,
		a:     []string{"connect@0s", stampCall("disconnect", refreshFor)},
	},
	"Foreground ends a doorbell's connection without background sync, and connects every account afresh": {
		steps: []step{disableBackgroundSync}, meanwhile: []step{ringDoorbell(time.Minute)}, then: []step{sendForeground},
		took: later,
		a:    []string{"connect@0s", stampCall("disconnect", later), stampCall("connect", later)},
		b:    []string{stampCall("connect", later)},
	},
	"a refresh connects every account for refreshFor, and runs no background pass": {
		steps: []step{sendRefresh(time.Minute)},
		took:  refreshFor,
		a:     []string{"connect@0s", stampCall("disconnect", refreshFor)},
		b:     []string{"connect@0s", stampCall("disconnect", refreshFor)},
	},
	"a refresh answers deadlineMargin before a near deadline, disconnected": {
		steps: []step{sendRefresh(near)},
		took:  deriveLatestAnswer(near),
		a:     []string{"connect@0s", stampCall("disconnect", deriveLatestAnswer(near))},
		b:     []string{"connect@0s", stampCall("disconnect", deriveLatestAnswer(near))},
	},
	// The systems debugger's case: the sockets go half-open while the OS sleeps the device. Outside the foreground the
	// core trusts no connection.
	"a refresh connects afresh, whatever the sockets seemed": {
		steps: []step{sendForeground, sendBackground(near), setProbeConns(halfOpen, halfOpen), sendRefresh(near)},
		took:  2 * deriveLatestAnswer(near),
		a: []string{"connect@0s", stampCall("disconnect", deriveLatestAnswer(near)),
			stampCall("connect", deriveLatestAnswer(near)), stampCall("disconnect", 2*deriveLatestAnswer(near))},
		b: []string{"connect@0s", stampCall("disconnect", deriveLatestAnswer(near)),
			stampCall("connect", deriveLatestAnswer(near)), stampCall("disconnect", 2*deriveLatestAnswer(near))},
	},
	"Wake does nothing in the foreground": {
		steps: []step{sendForeground, ringDoorbell(time.Minute), sendRefresh(time.Minute)},
		a:     []string{"connect@0s"}, b: []string{"connect@0s"},
	},
	"Foreground ends a doorbell's pass at once": {
		meanwhile: []step{ringDoorbell(time.Minute)}, then: []step{sendForeground},
		took: later,
		a:    []string{"background@0s", stampCall("background ended", later), stampCall("connect", later)},
		b:    []string{stampCall("connect", later)},
	},
	"Foreground ends a refresh, and the connections stay": {
		meanwhile: []step{sendRefresh(time.Minute)}, then: []step{sendForeground},
		took: later,
		a:    []string{"connect@0s", stampCall("probe", later)}, b: []string{"connect@0s", stampCall("probe", later)},
	},
	// The systems re-check's case, common on Android: the user leaves the app, and a reply's doorbell arrives within
	// the grace. A Wake waits for its turn only until its deadline.
	"a doorbell sent during Background's grace answers by its deadline, having run nothing, and the grace goes on": {
		steps:     []step{sendForeground},
		meanwhile: []step{sendBackground(time.Minute)},
		then:      []step{expectAnswerAfter(deriveLatestAnswer(near), ringDoorbell(near))},
		took:      backgroundGrace,
		a:         []string{"connect@0s", stampCall("disconnect", backgroundGrace)},
		b:         []string{"connect@0s", stampCall("disconnect", backgroundGrace)},
	},
	"a doorbell sent during a refresh answers by its deadline, having run nothing": {
		meanwhile: []step{sendRefresh(time.Minute)},
		then:      []step{expectAnswerAfter(deriveLatestAnswer(near), ringDoorbell(near))},
		took:      refreshFor,
		a:         []string{"connect@0s", stampCall("disconnect", refreshFor)},
		b:         []string{"connect@0s", stampCall("disconnect", refreshFor)},
	},
	"a doorbell sent during a refresh runs once the refresh ends, when its deadline allows": {
		meanwhile: []step{sendRefresh(time.Minute)},
		then:      []step{expectAnswerAfter(deriveLatestAnswer(time.Minute), ringDoorbell(time.Minute))},
		took:      later + deriveLatestAnswer(time.Minute),
		a: []string{
			"connect@0s", stampCall("disconnect", refreshFor), stampCall("background", refreshFor),
			stampCall("background ended", later+deriveLatestAnswer(time.Minute)),
		},
		b: []string{"connect@0s", stampCall("disconnect", refreshFor)},
	},
	"Foreground ends a Wake waiting for its turn, and the refresh it waits behind": {
		meanwhile: []step{sendRefresh(time.Minute), expectAnswerAfter(later, ringDoorbell(time.Minute))},
		then:      []step{sendForeground},
		took:      later,
		a:         []string{"connect@0s", stampCall("probe", later)}, b: []string{"connect@0s", stampCall("probe", later)},
	},
	// Go reads a missing Timestamp as 1970.
	"a refresh whose deadline has passed touches no account": {
		steps: []step{sendRefresh(-time.Second)},
	},
	"a Wake with no deadline does nothing": {
		steps: []step{func(c *Service, a, _ *client) error {
			_, refreshed := c.Wake(context.Background(), &corev1.WakeRequest{})
			_, rung := c.Wake(context.Background(), &corev1.WakeRequest{Doorbell: a.formatDoorbell()})
			return errors.Join(refreshed, rung)
		}},
	},
	"a Background without a deadline keeps the connections until its grace ends": {
		steps: []step{sendForeground, sendBackgroundWithoutDeadline},
		took:  min(backgroundGrace, stopBound-deadlineMargin),
		a:     []string{"connect@0s", stampCall("disconnect", min(backgroundGrace, stopBound-deadlineMargin))},
		b:     []string{"connect@0s", stampCall("disconnect", min(backgroundGrace, stopBound-deadlineMargin))},
	},
	"a Background without a deadline counts its wait behind a probe toward its bound": {
		steps:     []step{sendForeground, setProbeConns(alive, halfOpen)},
		meanwhile: []step{sendForeground, sendBackgroundWithoutDeadline},
		took:      min(probeDeadline+backgroundGrace, stopBound-deadlineMargin),
		a: []string{"connect@0s", "probe@0s", stampCall("reset", probeDeadline),
			stampCall("disconnect", min(probeDeadline+backgroundGrace, stopBound-deadlineMargin))},
		b: []string{"connect@0s", "probe@0s", stampCall("reset", probeDeadline),
			stampCall("disconnect", min(probeDeadline+backgroundGrace, stopBound-deadlineMargin))},
	},
	// Android sends ON_STOP's Background once Foreground answers, and stopBound leaves room for one probe ahead of it.
	"a Foreground whose probe runs out proves its reset in what is left of that probe's deadline": {
		steps: []step{sendForeground, setProbeConns(alive, halfOpen), holdOutboxesBehindSlowRedials, sendForeground,
			sendBackgroundWithoutDeadline},
		took: probeDeadline + stopBound - deadlineMargin,
		a: []string{"connect@0s", "probe@0s", stampCall("reset", probeDeadline),
			stampCall("disconnect", probeDeadline+stopBound-deadlineMargin)},
		b: []string{"connect@0s", "probe@0s", stampCall("reset", probeDeadline),
			stampCall("disconnect", probeDeadline+stopBound-deadlineMargin)},
	},
	// A free turn is taken even once the deadline has passed.
	"Background whose deadline has passed still disconnects, at once": {
		steps: []step{sendForeground, sendBackground(-time.Second)},
		a:     []string{"connect@0s", "disconnect@0s"}, b: []string{"connect@0s", "disconnect@0s"},
	},
	// A connection made on the old network is dead.
	"back online in the foreground, every connection is reset at once": {
		steps: []step{sendForeground, reportConnectivity(true)},
		a:     []string{"connect@0s", "reset@0s"}, b: []string{"connect@0s", "reset@0s"},
	},
	"back online in the background, the core waits": {
		steps: []step{sendForeground, sendBackground(0), reportConnectivity(true)},
		a:     []string{"connect@0s", "disconnect@0s"}, b: []string{"connect@0s", "disconnect@0s"},
	},
	"offline, Foreground connects but probes nothing": {
		steps: []step{reportConnectivity(false), sendForeground, sendForeground},
		a:     []string{"connect@0s"}, b: []string{"connect@0s"},
	},
}

// A Background without a deadline that holds the connections asks the host once, twice deadlineMargin before its
// stopBound ends, for the deadline the OS states, and a stated one replaces the bound; any other Background asks
// nothing. Each case's clients start disconnected, and both take the same calls.
func TestABackgroundWithoutADeadlineAsksTheHostForTheDeadlineTheOSStates(t *testing.T) {
	t.Parallel()
	const midRead = stopBound - 2*deadlineMargin + deadlineMargin/2
	for name, tc := range map[string]struct {
		stated        time.Duration // the host states the case's start plus this; 0 states none
		fails, stalls bool
		away          bool          // no Foreground first, so nothing is connected
		deadline      time.Duration // the Background's own, from the start; 0 for none
		turnHeld      time.Duration // how long another call holds the turn as the Background is sent
		foregroundAt  time.Duration // 0 for none
		answered      time.Duration
		reads, calls  []string
	}{
		"a stated deadline keeps the connections until deadlineMargin before it": {
			stated: 29 * time.Second, answered: 28 * time.Second,
			reads: []string{stampCall("read", stopBound-2*deadlineMargin)},
			calls: []string{"connect@0s", stampCall("disconnect", 28*time.Second)},
		},
		"backgroundGrace caps a stated deadline beyond it": {
			stated: backgroundGrace + 10*time.Second, answered: backgroundGrace,
			reads: []string{stampCall("read", stopBound-2*deadlineMargin)},
			calls: []string{"connect@0s", stampCall("disconnect", backgroundGrace)},
		},
		"a host that states none leaves the grace stopBound gives": {
			answered: stopBound - deadlineMargin,
			reads:    []string{stampCall("read", stopBound-2*deadlineMargin)},
			calls:    []string{"connect@0s", stampCall("disconnect", stopBound-deadlineMargin)},
		},
		"a read that fails leaves the grace stopBound gives": {
			fails: true, answered: stopBound - deadlineMargin,
			reads: []string{stampCall("read", stopBound-2*deadlineMargin)},
			calls: []string{"connect@0s", stampCall("disconnect", stopBound-deadlineMargin)},
		},
		"a read that stalls runs out by stopBound's grace": {
			stalls: true, answered: stopBound - deadlineMargin,
			reads: []string{stampCall("read", stopBound-2*deadlineMargin)},
			calls: []string{"connect@0s", stampCall("disconnect", stopBound-deadlineMargin)},
		},
		"a stated deadline already past ends the grace at once": {
			stated: 3 * time.Second, answered: stopBound - 2*deadlineMargin,
			reads: []string{stampCall("read", stopBound-2*deadlineMargin)},
			calls: []string{"connect@0s", stampCall("disconnect", stopBound-2*deadlineMargin)},
		},
		"a Foreground during the read ends it at once, and the connections stay": {
			stalls: true, foregroundAt: midRead, answered: midRead,
			reads: []string{stampCall("read", stopBound-2*deadlineMargin)},
			calls: []string{"connect@0s", stampCall("probe", midRead)},
		},
		"a Foreground before the read's moment ends the grace, asking nothing, and the connections stay": {
			stated: 29 * time.Second, foregroundAt: 2 * time.Second, answered: 2 * time.Second,
			calls: []string{"connect@0s", stampCall("probe", 2*time.Second)},
		},
		"a Background that carries a deadline asks nothing": {
			stated: 29 * time.Second, deadline: near, answered: deriveLatestAnswer(near),
			calls: []string{"connect@0s", stampCall("disconnect", deriveLatestAnswer(near))},
		},
		"a Background that holds no grace asks nothing": {
			stated: 29 * time.Second, away: true,
		},
		"a Background that takes the turn after the read's moment reads at once": {
			stated: 29 * time.Second, turnHeld: midRead, answered: 28 * time.Second,
			reads: []string{stampCall("read", midRead)},
			calls: []string{"connect@0s", stampCall("disconnect", 28*time.Second)},
		},
		"a Background that takes the turn late gives its read only what is left of its bound": {
			stalls: true, turnHeld: midRead, answered: stopBound - deadlineMargin,
			reads: []string{stampCall("read", midRead)},
			calls: []string{"connect@0s", stampCall("disconnect", stopBound-deadlineMargin)},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				a, b := newClient(closed), newClient(closed)
				host := app.Host{DeadlineFails: tc.fails}
				if tc.stated != 0 {
					host.Deadline = a.start.Add(tc.stated)
				}
				if tc.stalls {
					host.Stall = make(chan struct{})
				}
				var mu sync.Mutex
				var reads []string
				c, br, err := startLifecycle(network.Database.Open(t),
					corev1.NewPlatformHostServiceClient(func(procedure string, req []byte) ([]byte, error) {
						if procedure == corev1.PlatformHostServiceReadBackgroundDeadlineProcedure {
							mu.Lock()
							reads = append(reads, stampCall("read", time.Since(a.start)))
							mu.Unlock()
						}
						return host.Call(procedure, req)
					}), nil, a, b)
				if err != nil {
					t.Fatal(err)
				}
				var errs []error
				if !tc.away {
					errs = append(errs, sendForeground(c, a, b))
				}
				if tc.turnHeld != 0 {
					c.takeTurn(context.Background())
					go func() {
						time.Sleep(tc.turnHeld)
						c.returnTurn()
					}()
				}
				var req corev1.BackgroundRequest
				if tc.deadline != 0 {
					req.Deadline = timestamppb.New(a.start.Add(tc.deadline))
				}
				answered := make(chan error, 1)
				go func() {
					_, err := c.Background(context.Background(), &req)
					if took := time.Since(a.start); took != tc.answered {
						err = errors.Join(err, fmt.Errorf("Background answered after %s; want %s", took, tc.answered))
					}
					answered <- err
				}()
				synctest.Wait()
				if tc.foregroundAt != 0 {
					time.Sleep(tc.foregroundAt)
					errs = append(errs, sendForeground(c, a, b))
				}
				errs = append(errs, <-answered)
				if host.Stall != nil {
					close(host.Stall)
				}
				mu.Lock()
				if !slices.Equal(reads, tc.reads) {
					errs = append(errs, fmt.Errorf("the host was read %q; want %q", reads, tc.reads))
				}
				mu.Unlock()
				for _, cl := range []*client{a, b} {
					if got := cl.listCalls(); !slices.Equal(got, tc.calls) {
						errs = append(errs, fmt.Errorf("a client's calls %q; want %q", got, tc.calls))
					}
				}
				errs = append(errs, c.Close(func() {}))
				br.Stop()
				if err := errors.Join(errs...); err != nil {
					t.Error(err)
				}
			})
		})
	}
}

// Each network the core runs is named as its connector names itself (bridgev2's BridgeName), and none is named while
// the core runs no bridge.
func TestTheCoreNamesEachNetworkByItsConnector(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		if names := New(nil, nil, nil, logging.New(io.Discard), nil).ListNetworkNames(); names != nil {
			t.Errorf("a core with no bridge names %v; want none", names)
		}
		c, br, err := startLifecycle(network.Database.Open(t), nil, nil)
		if err != nil {
			t.Fatal(err)
		}
		defer br.Stop()
		running := br.Network.GetName()
		if names := c.ListNetworkNames(); len(names) != 1 || names[running.NetworkID] != running.DisplayName {
			t.Errorf("the core names %v; want %s named %q", names, running.NetworkID, running.DisplayName)
		}
	})
}

// Start opens core.sqlite in a data directory that exists, whether or not it names our server, and fails, opening
// nothing, when the directory does not exist.
func TestStartFailsWhenTheDataDirectoryDoesNotExist(t *testing.T) {
	t.Parallel()
	existing := func(t *testing.T) string { return t.TempDir() }
	for name, tc := range map[string]struct {
		dir     func(t *testing.T) string
		server  string
		started bool
	}{
		"an existing directory": {dir: existing, started: true},
		"a missing directory":   {dir: func(t *testing.T) string { return filepath.Join(t.TempDir(), "missing") }},
		"our server":            {dir: existing, server: "https://api.telephone.test", started: true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			// A strict stub with no answers: Start calls nothing on our server.
			c := New(app.Host{}.Serve(), stub.New(t).Transport, nil, logging.New(io.Discard), nil)
			_, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: tc.dir(t), ServerUrl: tc.server})
			if s := c.store.Load(); s != nil {
				t.Cleanup(func() {
					if err := s.Close(); err != nil {
						t.Error(err)
					}
				})
			}
			if started := err == nil; started != tc.started {
				t.Errorf("Start's error %v; want started %t", err, tc.started)
			}
			if opened := c.store.Load() != nil; opened != tc.started {
				t.Errorf("Start opened core.sqlite: %t; want %t", opened, tc.started)
			}
		})
	}
}

// Start opens core.sqlite, which the other services read only after it; a second Start fails.
func TestStartOpensTheStoreOnce(t *testing.T) {
	t.Parallel()
	c := New(app.Host{}.Serve(), nil, nil, logging.New(io.Discard), nil)
	if _, err := c.LoadStore(); !errors.Is(err, ErrNotStarted) {
		t.Fatalf("the store before Start: %v, want ErrNotStarted", err)
	}
	dir := t.TempDir()
	if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: dir}); err != nil {
		t.Fatal(err)
	}
	s, err := c.LoadStore()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := s.Close(); err != nil {
			t.Error(err)
		}
	})
	if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: dir}); err == nil {
		t.Error("a second Start succeeded")
	}
}

// makeInstalledDirectory returns a data directory an earlier Start of this install left core.sqlite in.
func makeInstalledDirectory(t *testing.T) string {
	dir := t.TempDir()
	s, err := store.Open(t.Context(), filepath.Join(dir, "core.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	return dir
}

// A Start that creates core.sqlite, as a fresh install does, deletes any session token, and its provider, an earlier
// install left in the keychain (iOS keeps keychain items across an uninstall) before it answers, and sends nothing,
// so it answers at once while our server holds every call. The foreground's Run then signs that session out on our
// server once, with the old token, whatever the answer and within a call's deadline. A Start over an existing
// core.sqlite keeps the token and sends nothing. The log never holds the token.
func TestAFreshInstallEndsTheSessionAnEarlierOneLeft(t *testing.T) {
	t.Parallel()
	signedOut, err := backend.AnswerSignOut()
	if err != nil {
		t.Fatal(err)
	}
	unanswered, err := backend.BuildSignOutExchange(stub.Response{})
	if err != nil {
		t.Fatal(err)
	}
	fresh := func(t *testing.T) string { return t.TempDir() }
	const leftover = "t-" + sink.Sentinel
	for name, tc := range map[string]struct {
		dir       func(*testing.T) string
		server    string
		token     string // the keychain's, before Start
		exchanges []stub.Exchange
		kept      string // the keychain's, after Start
		bearers   []string
	}{
		"a fresh install": {dir: fresh, server: backend.Server, token: leftover,
			exchanges: []stub.Exchange{signedOut}, bearers: []string{"Bearer " + leftover}},
		"a fresh install whose server does not answer": {dir: fresh, server: backend.Server, token: leftover,
			exchanges: []stub.Exchange{stub.Hold(unanswered)}, bearers: []string{"Bearer " + leftover}},
		"a fresh install that names no server": {dir: fresh, token: leftover},
		"a fresh install with no token":        {dir: fresh, server: backend.Server},
		"an existing install": {dir: makeInstalledDirectory, server: backend.Server, token: leftover,
			kept: leftover},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				log := sink.New(t)
				keychain := app.SeedKeychain(tc.token, corev1.SignInProvider_SIGN_IN_PROVIDER_GOOGLE)
				stubbed := stub.New(t, tc.exchanges...)
				c := New(app.Host{Keychain: keychain}.Serve(), stubbed.Transport, nil, logging.New(log), nil)
				began := time.Now()
				_, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: tc.dir(t), ServerUrl: tc.server})
				if err != nil {
					t.Fatal(err)
				}
				took := time.Since(began)
				token, provider := keychain.ReadToken(), keychain.ReadProvider()
				sent := len(stub.ListSent(stubbed))
				if tc.kept == "" {
					// Only a fresh install goes to the foreground, where Run sends the leftover's sign-out: a kept
					// token would have Run read the state, which no exchange here answers.
					if err := sendForeground(c, nil, nil); err != nil {
						t.Error(err)
					}
					time.Sleep(2 * time.Minute)
					synctest.Wait()
				}
				if err := c.Close(func() {}); err != nil {
					t.Error(err)
				}
				if took != 0 || sent != 0 {
					t.Errorf("Start took %v and sent %d calls; want none of either", took, sent)
				}
				if token != tc.kept || (provider != "") != (tc.kept != "") {
					t.Errorf("after Start the keychain holds a token: %t, a provider: %t; want %t", token != "",
						provider != "", tc.kept != "")
				}
				var bearers []string
				for _, sent := range stub.ListSent(stubbed) {
					bearers = append(bearers, sent.Authorization)
				}
				if !slices.Equal(bearers, tc.bearers) {
					t.Errorf("our server was sent calls carrying %q; want %q", bearers, tc.bearers)
				}
			})
		})
	}
}

// The extension's Start over a directory where the app's has not made core.sqlite fails, creating nothing and taking no
// token, so the app's next Start is still a fresh install's: it takes the session token an earlier install left.
func TestTheExtensionsStartBeforeTheAppsFailsAndLeavesTheFreshInstallToTheApp(t *testing.T) {
	t.Parallel()
	const leftover = "t-" + sink.Sentinel
	keychain := app.SeedKeychain(leftover, corev1.SignInProvider_SIGN_IN_PROVIDER_GOOGLE)
	dir := t.TempDir()
	extension := New(app.Host{Keychain: keychain}.Serve(), nil, nil, logging.New(io.Discard), nil)
	if _, err := extension.Start(t.Context(), &corev1.StartRequest{DataDirectory: dir,
		Process: corev1.ProcessKind_PROCESS_KIND_EXTENSION}); err == nil {
		t.Error("the extension's Start over a directory with no core.sqlite succeeded")
	}
	if _, err := os.Stat(filepath.Join(dir, "core.sqlite")); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("after the extension's Start core.sqlite: %v; want none", err)
	}
	if keychain.ReadToken() != leftover {
		t.Fatal("the extension's Start took the token an earlier install left")
	}
	c := New(app.Host{Keychain: keychain}.Serve(), nil, nil, logging.New(io.Discard), nil)
	if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: dir}); err != nil {
		t.Fatal(err)
	}
	if err := c.Close(func() {}); err != nil {
		t.Error(err)
	}
	if keychain.ReadToken() != "" || keychain.ReadProvider() != "" {
		t.Error("after the app's Start the keychain holds the token, or its provider; want neither")
	}
}

// A Start that would create core.sqlite, over a keychain that refuses the read of a leftover token or its delete,
// fails before core.sqlite exists and sends nothing, so the next Start is still a fresh install's: with the keychain
// answering, it deletes the token.
func TestAFreshInstallWhoseKeychainRefusesFailsAndTriesAgain(t *testing.T) {
	t.Parallel()
	const leftover = "t-" + sink.Sentinel
	refused := errors.New("the keychain refused the delete")
	for name, refusing := range map[string]func(*app.Keychain) app.Host{
		"a keychain that cannot be read": func(k *app.Keychain) app.Host { return app.Host{Keychain: k, Locked: true} },
		"a keychain that takes no delete": func(k *app.Keychain) app.Host {
			return app.Host{Keychain: k, Keep: func(string) error { return refused }}
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			log := sink.New(t)
			keychain := app.SeedKeychain(leftover, corev1.SignInProvider_SIGN_IN_PROVIDER_GOOGLE)
			stubbed := stub.New(t)
			dir := t.TempDir()
			start := &corev1.StartRequest{DataDirectory: dir, ServerUrl: backend.Server}
			c := New(refusing(keychain).Serve(), stubbed.Transport, nil, logging.New(log), nil)
			if _, err := c.Start(t.Context(), start); err == nil {
				t.Error("Start over a refusing keychain succeeded")
			}
			if _, err := os.Stat(filepath.Join(dir, "core.sqlite")); !errors.Is(err, fs.ErrNotExist) {
				t.Errorf("after the failed Start core.sqlite: %v; want none", err)
			}
			if c.store.Load() != nil {
				t.Error("the failed Start opened core.sqlite")
			}
			sink.Clean(t, log, sink.FormatLine(slog.LevelError,
				"the session token an earlier install left could not be read and deleted"))
			again := New(app.Host{Keychain: keychain}.Serve(), stubbed.Transport, nil, logging.New(log), nil)
			if _, err := again.Start(t.Context(), start); err != nil {
				t.Fatal(err)
			}
			if err := again.Close(func() {}); err != nil {
				t.Error(err)
			}
			if keychain.ReadToken() != "" || keychain.ReadProvider() != "" {
				t.Error("after the next Start the keychain holds the token, or its provider; want neither")
			}
			if sent := len(stub.ListSent(stubbed)); sent != 0 {
				t.Errorf("our server was sent %d calls; want none", sent)
			}
		})
	}
}

// LoadSync tells its readers apart by what Start was told: not started, started with no server, or started with one,
// whose memory windows it returns. The extension's core runs no memory windows, so to it no server is named.
func TestLoadSyncAnswersByTheServerStartNamed(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		start   bool
		server  string
		process corev1.ProcessKind
		want    error
		windows bool
	}{
		"before Start":            {want: ErrNotStarted},
		"a Start with no server":  {start: true, want: coresync.ErrNoServer},
		"a Start naming a server": {start: true, server: backend.Server, windows: true},
		"the extension's Start naming a server": {start: true, server: backend.Server,
			process: corev1.ProcessKind_PROCESS_KIND_EXTENSION, want: coresync.ErrNoServer},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			c := New(app.Host{}.Serve(), stub.New(t).Transport, nil, logging.New(io.Discard), nil)
			if tc.start {
				_, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: makeInstalledDirectory(t),
					ServerUrl: tc.server, Process: tc.process})
				if err != nil {
					t.Fatal(err)
				}
				defer func() {
					if err := c.Close(func() {}); err != nil {
						t.Error(err)
					}
				}()
			}
			windows, err := c.LoadSync()
			if !errors.Is(err, tc.want) || (windows != nil) != tc.windows {
				t.Errorf("LoadSync = %v, %v; want windows: %t, %v", windows, err, tc.windows, tc.want)
			}
		})
	}
}

// startNetworkLifecycle starts a lifecycle in dir over a test network, as Start starts the app's, whose one account,
// if account is set, has cl for its client. It closes when t ends.
func startNetworkLifecycle(t *testing.T, dir string, cl *client, account bool) *Service {
	testnet := &network.Connector{ID: "testnet", Client: func(*bridgev2.UserLogin) bridgev2.NetworkAPI { return cl }}
	c := New(app.Host{}.Serve(), nil, &bridge.Network{Connector: testnet, Config: config.BuildBridge()},
		logging.New(io.Discard), nil)
	if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: dir}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		synctest.Wait()
		if err := c.Close(func() {}); err != nil {
			t.Error(err)
		}
	})
	if account {
		user, err := testnet.FindBridge().GetUserByMXID(t.Context(), bridge.UserID)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := user.NewLogin(t.Context(), &database.UserLogin{ID: "account"}, nil); err != nil {
			t.Fatal(err)
		}
	}
	return c
}

// holdsSentinel reports whether the database at path or its WAL holds the marker; a missing file holds none.
func holdsSentinel(t *testing.T, path string) bool {
	held, err := sink.FindSentinelInDatabase(path)
	if err != nil {
		t.Fatal(err)
	}
	return held
}

// RestartBridge ends the links in progress, then opens the bridge again, which every later load reaches. Asked to
// drop the network's file, it opens over an empty one: the file goes whole, its WAL with it, and another network's
// file stays. Unasked, the bridge opens over what it held.
func TestRestartBridgeOpensTheBridgeAgainOverAnEmptyFileOnlyWhenAsked(t *testing.T) {
	t.Parallel()
	for name, drop := range map[string]bool{"kept": false, "dropped": true} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				dir := t.TempDir()
				c := startNetworkLifecycle(t, dir, nil, false)
				ctx := t.Context()
				old, err := c.LoadBridge()
				if err != nil {
					t.Fatal(err)
				}
				if err := old.DB.KV.SetWithError(ctx, "marker", sink.Sentinel); err != nil {
					t.Fatal(err)
				}
				file := filepath.Join(dir, "networks", "testnet.sqlite")
				other := filepath.Join(dir, "networks", "other.sqlite")
				if err := os.WriteFile(other, []byte(sink.Sentinel), 0600); err != nil {
					t.Fatal(err)
				}
				if !holdsSentinel(t, file) {
					t.Fatal("the network file and its WAL hold no marker before the restart")
				}
				var ended int
				endLinks := func() {
					ended++
					if _, err := c.LoadBridge(); !errors.Is(err, ErrNotStarted) {
						t.Error("the restart ended the links with the old bridge still loaded, where a link could begin")
					}
				}
				if err := c.RestartBridge(ctx, endLinks, drop); err != nil {
					t.Fatal(err)
				}
				if ended != 1 {
					t.Errorf("the restart ended the links %d times; want once", ended)
				}
				restarted, err := c.LoadBridge()
				if err != nil || restarted == old {
					t.Fatalf("after the restart LoadBridge answers the old bridge: %t (%v)", restarted == old, err)
				}
				if matrix, err := c.LoadMatrix(); err != nil || matrix != restarted.Matrix {
					t.Errorf("after the restart LoadMatrix answers another bridge's Matrix side (%v)", err)
				}
				if kept := restarted.DB.KV.Get(ctx, "marker") == sink.Sentinel; kept == drop {
					t.Errorf("the restarted bridge kept what the file held: %t; want %t", kept, !drop)
				}
				if held := holdsSentinel(t, file); held == drop {
					t.Errorf("the network file or its WAL holds the marker after the restart: %t; want %t", held, !drop)
				}
				if !holdsSentinel(t, other) {
					t.Error("the restart removed another network's file")
				}
			})
		})
	}
}

// A restart that drops the network's file removes it only once no connection holds it. A goroutine bridgev2 or a
// connector began, which the old bridge's stop cancels but does not wait for, can still be in a query or a connect on
// the old file. A connection left there maps the WAL index by the file's name, and so truncates the new file's under
// the new bridge (SIGBUS).
func TestRestartBridgeDropsTheNetworkFileOnlyOnceNoConnectionHoldsIt(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		c := startNetworkLifecycle(t, t.TempDir(), nil, false)
		_, db, err := c.LoadBridgeAndDatabase()
		if err != nil {
			t.Fatal(err)
		}
		straggler, err := db.Conn(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		restarted := make(chan error, 1)
		go func() { restarted <- c.RestartBridge(t.Context(), func() {}, true) }()
		synctest.Wait()
		select {
		case err := <-restarted:
			t.Errorf("the restart dropped the network's file while a connection to it was still open (%v)", err)
			if err := straggler.Close(); err != nil {
				t.Error(err)
			}
			return
		default:
		}
		if err := straggler.Close(); err != nil {
			t.Fatal(err)
		}
		if err := <-restarted; err != nil {
			t.Fatal(err)
		}
	})
}

// A drop waits for the network's last account: while the bridge holds one, such as one a link ending just now
// linked, nothing restarts and the file stays.
func TestRestartBridgeDropsNothingWhileAnAccountRemains(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		c := startNetworkLifecycle(t, dir, newClient(alive), true)
		old, err := c.LoadBridge()
		if err != nil {
			t.Fatal(err)
		}
		if err := old.DB.KV.SetWithError(t.Context(), "marker", sink.Sentinel); err != nil {
			t.Fatal(err)
		}
		if err := c.RestartBridge(t.Context(), func() {}, true); err != nil {
			t.Fatal(err)
		}
		if kept, err := c.LoadBridge(); err != nil || kept != old {
			t.Errorf("a drop with an account left restarted the bridge: %t (%v)", kept != old, err)
		}
		if matrix, err := c.LoadMatrix(); err != nil || matrix != old.Matrix {
			t.Errorf("a drop with an account left loads another Matrix side (%v)", err)
		}
		if old.DB.KV.Get(t.Context(), "marker") != sink.Sentinel {
			t.Error("a drop with an account left emptied the network file")
		}
	})
}

// Start removes the network's file before it opens the bridge when core.sqlite holds no account on the network, so a
// drop a kill cut short, or that failed, ends there; a file an account owns opens as it was.
func TestStartDropsTheNetworkFileNoAccountOwns(t *testing.T) {
	t.Parallel()
	for name, owned := range map[string]bool{"owned": true, "no account's": false} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				dir := t.TempDir()
				testnet := &network.Connector{ID: "testnet",
					Client: func(*bridgev2.UserLogin) bridgev2.NetworkAPI { return newClient(closed) }}
				first := New(app.Host{}.Serve(), nil, &bridge.Network{Connector: testnet, Config: config.BuildBridge()},
					logging.New(io.Discard), nil)
				if _, err := first.Start(t.Context(), &corev1.StartRequest{DataDirectory: dir}); err != nil {
					t.Fatal(err)
				}
				br, err := first.LoadBridge()
				if err != nil {
					t.Fatal(err)
				}
				if owned {
					user, err := br.GetUserByMXID(t.Context(), bridge.UserID)
					if err != nil {
						t.Fatal(err)
					}
					login, err := user.NewLogin(t.Context(), &database.UserLogin{ID: "account"}, nil)
					if err != nil {
						t.Fatal(err)
					}
					login.BridgeState.Send(status.BridgeState{StateEvent: status.StateConnected})
				}
				if err := br.DB.KV.SetWithError(t.Context(), "marker", sink.Sentinel); err != nil {
					t.Fatal(err)
				}
				synctest.Wait() // the account's first state writes its row
				if err := first.Close(func() {}); err != nil {
					t.Fatal(err)
				}
				c := startNetworkLifecycle(t, dir, newClient(closed), false)
				reopened, err := c.LoadBridge()
				if err != nil {
					t.Fatal(err)
				}
				if kept := reopened.DB.KV.Get(t.Context(), "marker") == sink.Sentinel; kept != owned {
					t.Errorf("Start kept the network file: %t; want %t", kept, owned)
				}
			})
		})
	}
}

// Start lets go the staged files no send names, once per core: a restart sweeps none, so a send that has staged its
// file but not yet queued it keeps the file across the restart.
func TestOnlyStartSweepsTheStagedFiles(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		sending := filepath.Join(dir, "sending")
		if err := os.MkdirAll(sending, 0700); err != nil {
			t.Fatal(err)
		}
		left, staged := filepath.Join(sending, "left"), filepath.Join(sending, "staged")
		if err := os.WriteFile(left, nil, 0600); err != nil {
			t.Fatal(err)
		}
		c := startNetworkLifecycle(t, dir, nil, false)
		if _, err := os.Stat(left); !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("Start kept a staged file no send names (%v)", err)
		}
		if err := os.WriteFile(staged, nil, 0600); err != nil {
			t.Fatal(err)
		}
		if err := c.RestartBridge(t.Context(), func() {}, false); err != nil {
			t.Fatal(err)
		}
		if _, err := os.Stat(staged); err != nil {
			t.Errorf("a restart swept a staged file whose send is not yet queued (%v)", err)
		}
	})
}

// Only the app's Start settles a send a dead process left claimed: it is unknown once Start answers, so before any
// account connects, since the network may have it or not. The extension's Start, a second process over the app's data
// directory, leaves it claimed, since the app may be dispatching it still. A Start that names no process is the app's.
func TestOnlyTheAppsStartSettlesASendADeadProcessLeftClaimed(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		process corev1.ProcessKind
		want    corev1.MessageStatus
	}{
		"the app's": {process: corev1.ProcessKind_PROCESS_KIND_APP,
			want: corev1.MessageStatus_MESSAGE_STATUS_UNKNOWN},
		"an unnamed process's": {want: corev1.MessageStatus_MESSAGE_STATUS_UNKNOWN},
		"the extension's": {process: corev1.ProcessKind_PROCESS_KIND_EXTENSION,
			want: corev1.MessageStatus_MESSAGE_STATUS_PENDING},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			dir, chat, rowid := makeClaimedSendDirectory(t)
			c := New(app.Host{}.Serve(), nil, nil, logging.New(io.Discard), nil)
			if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: dir, Process: tc.process}); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if err := c.Close(func() {}); err != nil {
					t.Error(err)
				}
			})
			s, err := c.LoadStore()
			if err != nil {
				t.Fatal(err)
			}
			var rows []coredb.Message
			if err := s.Read(t.Context(), func(q *coredb.Queries) (err error) {
				rows, err = q.ListMessagesByRowid(t.Context(), coredb.ListMessagesByRowidParams{
					Rowids: fmt.Sprintf("[%d]", rowid), ChatID: chat})
				return err
			}); err != nil || len(rows) != 1 {
				t.Fatalf("the send's row: %d rows, %v; want one", len(rows), err)
			}
			if rows[0].Status != tc.want {
				t.Errorf("after Start the send is %s; want %s", rows[0].Status, tc.want)
			}
		})
	}
}

// makeClaimedSendDirectory returns a data directory whose core.sqlite holds a send the outbox claimed and had begun to
// dispatch when its process died, with the send's chat and row.
func makeClaimedSendDirectory(t *testing.T) (dir string, chat, rowid int64) {
	dir = t.TempDir()
	s, err := store.Open(t.Context(), filepath.Join(dir, "core.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	pending, waiting := store.ReadOutboxStatuses()
	if err := s.Write(t.Context(), func(q *coredb.Queries) error {
		account, err := q.ReadAccount(t.Context(), coredb.ReadAccountParams{Network: "testnet", LoginID: "account"})
		if err != nil {
			return err
		}
		if chat, err = q.UpsertChat(t.Context(), coredb.UpsertChatParams{Key: "chat", AccountID: account,
			Capabilities: "{}"}); err != nil {
			return err
		}
		command := sql.NullString{String: "send", Valid: true}
		if rowid, err = q.InsertMessage(t.Context(), coredb.InsertMessageParams{ChatID: chat, Sender: "me", FromMe: true,
			Text: sink.Sentinel, Status: pending, CommandID: command, Kind: corev1.RowKind_ROW_KIND_MESSAGE}); err != nil {
			return err
		}
		if err := q.ClaimSend(t.Context(), coredb.ClaimSendParams{CommandID: command.String, ChatID: chat,
			MessageRowid: sql.NullInt64{Int64: rowid, Valid: true}, Kind: corev1.CommandKind_COMMAND_KIND_SEND,
			State: pending}); err != nil {
			return err
		}
		return q.BeginCommandHandOver(t.Context(), coredb.BeginCommandHandOverParams{CommandID: command.String,
			Pending: pending, Waiting: waiting})
	}); err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	return dir, chat, rowid
}

// The extension's Start opens the bridge as bridgev2 opens one in the background: it runs no post-start pass, which
// writes the bridge's info version, and no disappearing-message loop. The app's runs both.
func TestTheExtensionsStartRunsNoneOfTheAppsLoops(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		process corev1.ProcessKind
		loops   bool
	}{
		"the app's":       {process: corev1.ProcessKind_PROCESS_KIND_APP, loops: true},
		"the extension's": {process: corev1.ProcessKind_PROCESS_KIND_EXTENSION},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				testnet := &network.Connector{ID: "testnet",
					Capabilities: &bridgev2.NetworkGeneralCapabilities{DisappearingMessages: true}}
				c := New(app.Host{}.Serve(), nil, &bridge.Network{Connector: testnet, Config: config.BuildBridge()},
					logging.New(io.Discard), nil)
				if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: makeInstalledDirectory(t),
					Process: tc.process}); err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() {
					if err := c.Close(func() {}); err != nil {
						t.Error(err)
					}
				})
				synctest.Wait()
				br, err := c.LoadBridge()
				if err != nil {
					t.Fatal(err)
				}
				if posted := br.DB.KV.Get(t.Context(), database.KeyBridgeInfoVersion) != ""; posted != tc.loops {
					t.Errorf("the post-start pass ran: %t; want %t", posted, tc.loops)
				}
				if looped := !br.DisappearLoop.GetNextCheck().IsZero(); looped != tc.loops {
					t.Errorf("the disappearing-message loop ran: %t; want %t", looped, tc.loops)
				}
			})
		})
	}
}

// The extension's Start leaves the app's files: a staged file no send names, which the app may have staged for a send
// it has not yet queued, and the network's file while core.sqlite holds no account on it, which a link the app runs
// may be writing.
func TestTheExtensionsStartLeavesTheAppsFiles(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		dir := makeInstalledDirectory(t)
		sending, networks := filepath.Join(dir, "sending"), filepath.Join(dir, "networks")
		for _, made := range []string{sending, networks} {
			if err := os.MkdirAll(made, 0700); err != nil {
				t.Fatal(err)
			}
		}
		staged, linking := filepath.Join(sending, "staged"), filepath.Join(networks, "testnet.sqlite")
		if err := os.WriteFile(staged, nil, 0600); err != nil {
			t.Fatal(err)
		}
		db, err := store.OpenNetwork(linking)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := db.ExecContext(t.Context(), "CREATE TABLE linking (marker TEXT); INSERT INTO linking VALUES (?)",
			sink.Sentinel); err != nil {
			t.Fatal(err)
		}
		if err := db.Close(); err != nil {
			t.Fatal(err)
		}
		testnet := &network.Connector{ID: "testnet"}
		c := New(app.Host{}.Serve(), nil, &bridge.Network{Connector: testnet, Config: config.BuildBridge()},
			logging.New(io.Discard), nil)
		if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: dir,
			Process: corev1.ProcessKind_PROCESS_KIND_EXTENSION}); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			synctest.Wait()
			if err := c.Close(func() {}); err != nil {
				t.Error(err)
			}
		})
		if _, err := os.Stat(staged); err != nil {
			t.Errorf("the extension's Start swept a staged file (%v)", err)
		}
		if !holdsSentinel(t, linking) {
			t.Error("the extension's Start removed the network file no account owns")
		}
	})
}

// The accounts of the bridge a restart opens connect when the core had connected the old one's, as Foreground left
// them; in the background they stay as Start leaves them.
func TestRestartBridgeConnectsTheAccountsTheCoreHadConnected(t *testing.T) {
	t.Parallel()
	for name, foreground := range map[string]bool{"in the foreground": true, "in the background": false} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				cl := newClient(closed)
				c := startNetworkLifecycle(t, t.TempDir(), cl, true)
				var want []string
				if foreground {
					if _, err := c.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
						t.Fatal(err)
					}
					want = append(want, stampCall("connect", 0))
				}
				if err := c.RestartBridge(t.Context(), func() {}, false); err != nil {
					t.Fatal(err)
				}
				want = append(want, stampCall("disconnect", 0))
				if foreground {
					want = append(want, stampCall("connect", 0))
				}
				if calls := cl.listCalls(); !slices.Equal(calls, want) {
					t.Errorf("the account's client was called %v; want %v", calls, want)
				}
			})
		})
	}
}

// A lifecycle that has not started, or has closed, restarts nothing and ends no link.
func TestRestartBridgeAnswersNotStartedOutsideStartAndClose(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		testnet := &network.Connector{ID: "testnet"}
		c := New(app.Host{}.Serve(), nil, &bridge.Network{Connector: testnet, Config: config.BuildBridge()},
			logging.New(io.Discard), nil)
		endLinks := func() { t.Error("a restart that cannot run ended the links") }
		if err := c.RestartBridge(t.Context(), endLinks, true); !errors.Is(err, ErrNotStarted) {
			t.Errorf("a restart before Start answered %v; want ErrNotStarted", err)
		}
		if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: t.TempDir()}); err != nil {
			t.Fatal(err)
		}
		if err := c.Close(func() {}); err != nil {
			t.Fatal(err)
		}
		if err := c.RestartBridge(t.Context(), endLinks, true); !errors.Is(err, ErrNotStarted) {
			t.Errorf("a restart after Close answered %v; want ErrNotStarted", err)
		}
		if _, err := c.LoadBridge(); !errors.Is(err, ErrNotStarted) {
			t.Error("a restart after Close opened a bridge")
		}
	})
}
