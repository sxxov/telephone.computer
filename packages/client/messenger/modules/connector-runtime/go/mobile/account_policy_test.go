package mobile

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/types/events"
	"maunium.net/go/mautrix/bridgev2/status"

	"telephone.computer/connector-runtime/localmatrix"
	devicesync "telephone.computer/connector-runtime/sync"
)

// testClock is the time the policy and the send gate run on in tests: it
// moves only when a test advances it.
type testClock struct {
	mu     sync.Mutex
	now    time.Time
	timers []*testTimer
}

type testTimer struct {
	at   time.Time
	wait time.Duration
	fire chan time.Time
}

func newTestClock() *testClock {
	return &testClock{now: time.Date(2026, 10, 17, 9, 0, 0, 0, time.UTC)}
}

func (clock *testClock) Now() time.Time {
	clock.mu.Lock()
	defer clock.mu.Unlock()
	return clock.now
}

func (clock *testClock) After(d time.Duration) <-chan time.Time {
	clock.mu.Lock()
	defer clock.mu.Unlock()
	timer := &testTimer{at: clock.now.Add(d), wait: d, fire: make(chan time.Time, 1)}
	if d <= 0 {
		timer.fire <- clock.now
		return timer.fire
	}
	clock.timers = append(clock.timers, timer)
	return timer.fire
}

// advance moves the clock and fires every timer it passed.
func (clock *testClock) advance(d time.Duration) {
	clock.mu.Lock()
	defer clock.mu.Unlock()
	clock.now = clock.now.Add(d)
	kept := clock.timers[:0]
	for _, timer := range clock.timers {
		if clock.now.Before(timer.at) {
			kept = append(kept, timer)
			continue
		}
		timer.fire <- clock.now
	}
	clock.timers = kept
}

// waiting is how many timers are pending, so a test knows a goroutine has
// reached its wait.
func (clock *testClock) waiting() int {
	return clock.waitingUnder(time.Duration(1<<62 - 1))
}

// waitingUnder counts the pending timers set for less than limit: the send
// gate's spacing waits, not the 30 s cap each send keeps beside them.
func (clock *testClock) waitingUnder(limit time.Duration) int {
	clock.mu.Lock()
	defer clock.mu.Unlock()
	count := 0
	for _, timer := range clock.timers {
		if timer.wait < limit {
			count++
		}
	}
	return count
}

// policyProbe is a policy on a test clock with a jitter the test sets, and
// the hints and log events it produced.
type policyProbe struct {
	*accountPolicy
	clock  *testClock
	jitter atomic.Uint64
	hints  atomic.Int64
	mu     sync.Mutex
	events []string
}

func newPolicyProbe(t *testing.T) *policyProbe {
	t.Helper()
	probe := &policyProbe{clock: newTestClock()}
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	probe.accountPolicy = newAccountPolicy(ctx, probe.clock,
		func() float64 { return float64(probe.jitter.Load()) / 1000 },
		func() { probe.hints.Add(1) },
		func(event string, _ devicesync.Fields) {
			probe.mu.Lock()
			probe.events = append(probe.events, event)
			probe.mu.Unlock()
		})
	return probe
}

func (probe *policyProbe) logged() []string {
	probe.mu.Lock()
	defer probe.mu.Unlock()
	return append([]string(nil), probe.events...)
}

// eventuallyHints waits for the hints a timer goroutine sends.
func (probe *policyProbe) eventuallyHints(t *testing.T, want int64) {
	t.Helper()
	eventually(t, "the policy hints", func() (int64, bool) { return probe.hints.Load(), probe.hints.Load() >= want })
}

func TestRateLimitBacksOffWithJitterAndReportsWaiting(t *testing.T) {
	probe := newPolicyProbe(t)
	const account = "60100000001"
	probe.linked(account, time.Time{})
	if got := probe.status(account); got.State != accountOK {
		t.Fatalf("a fresh account is %+v", got)
	}

	// Each limit in a row waits twice as long, to the maximum, cut by up to
	// half at random: [d/2, d) of 60 s, 120 s, ... 15 min.
	wantFull := []time.Duration{time.Minute, 2 * time.Minute, 4 * time.Minute, 8 * time.Minute, 15 * time.Minute, 15 * time.Minute}
	for _, jitter := range []uint64{0, 999} {
		probe.jitter.Store(jitter)
		for index, full := range wantFull {
			probe.rateLimited(account)
			state := probe.status(account)
			wait := state.RetryAt.Sub(probe.clock.Now())
			if state.State != accountWaiting || state.Reason != reasonRateLimited || wait < full/2 || wait >= full {
				t.Fatalf("jitter %d, limit %d: state %+v, wait %v, want [%v, %v)", jitter, index+1, state, wait, full/2, full)
			}
			if !probe.held(account) {
				t.Fatalf("limit %d did not hold the account", index+1)
			}
			// A limit reported while the account waits (a send already in
			// flight) neither lengthens the wait nor counts as another hit.
			probe.rateLimited(account)
			if again := probe.status(account); !again.RetryAt.Equal(state.RetryAt) {
				t.Fatalf("a second limit moved the wait from %v to %v", state.RetryAt, again.RetryAt)
			}
			probe.clock.advance(wait)
			if got := probe.status(account); got.State != accountOK {
				t.Fatalf("after the wait the account is %+v", got)
			}
		}
		// A send that succeeds ends the run: the next limit waits the base again.
		probe.sendSucceeded(account)
		probe.rateLimited(account)
		if wait := probe.status(account).RetryAt.Sub(probe.clock.Now()); wait < 30*time.Second || wait >= time.Minute {
			t.Fatalf("after a success the wait is %v, want [30s, 60s)", wait)
		}
		probe.clock.advance(time.Minute)
		probe.sendSucceeded(account)
	}
}

func TestRateLimitAnnouncesItsStartAndItsEnd(t *testing.T) {
	probe := newPolicyProbe(t)
	probe.rateLimited("60100000002")
	if probe.hints.Load() != 1 {
		t.Fatalf("hints after the limit = %d, want the one that says waiting", probe.hints.Load())
	}
	// The wait ends at the clock's time, and the app is told then so it
	// delivers what waited; nothing polls.
	eventually(t, "the wait's timer", func() (int, bool) { return probe.clock.waiting(), probe.clock.waiting() == 1 })
	probe.clock.advance(time.Minute)
	probe.eventuallyHints(t, 2)
	if got := probe.logged(); len(got) != 2 || got[0] != "account.waiting" || got[1] != "account.wait_ended" {
		t.Fatalf("policy events = %v", got)
	}
}

func TestTemporaryBanRestrictsTheAccountAndStopsItsSource(t *testing.T) {
	probe := newPolicyProbe(t)
	const account = "60100000003"
	probe.linked(account, time.Time{})
	var stops atomic.Int64
	stop := func() { stops.Add(1) }

	probe.observeWhatsApp(account, &events.TemporaryBan{Code: events.TempBanSentToTooManyPeople, Expire: 2 * time.Hour}, stop)
	state := probe.status(account)
	if state.State != accountRestricted || state.Reason != "temporary_ban_101" || !state.RetryAt.Equal(probe.clock.Now().Add(2*time.Hour)) {
		t.Fatalf("banned account = %+v", state)
	}
	if stops.Load() != 1 || !probe.held(account) {
		t.Fatalf("the ban stopped the source %d times; held=%v", stops.Load(), probe.held(account))
	}
	// A ban the source did not date has no end to show.
	other := "60100000004"
	probe.observeWhatsApp(other, &events.TemporaryBan{Code: events.TempBanBlockedByUsers}, stop)
	if got := probe.status(other); got.Reason != "temporary_ban_102" || !got.RetryAt.IsZero() {
		t.Fatalf("undated ban = %+v", got)
	}
	// Time alone does not lift it, and neither does more data or a rate limit's end:
	// only the source accepting the account again does.
	probe.clock.advance(3 * time.Hour)
	probe.observeWhatsApp(account, &events.Receipt{}, stop)
	if got := probe.status(account); got.State != accountRestricted {
		t.Fatalf("restriction lifted without a connection: %+v", got)
	}
	probe.observeWhatsApp(account, &events.Connected{}, stop)
	if got := probe.status(account); got.State != accountOK || probe.held(account) {
		t.Fatalf("after the source accepted the account again it is %+v", got)
	}
	if stops.Load() != 2 {
		t.Fatalf("source stops = %d, want one per ban", stops.Load())
	}
}

func TestMetaCheckpointChallengeAndSuspensionRestrictTheAccount(t *testing.T) {
	for code, want := range map[string]string{
		"fb-checkpoint-required": reasonMetaCheckpoint,
		"fb-challenge-required":  reasonMetaChallenge,
		"ig-challenge-required":  reasonMetaChallenge,
		"fb-account-suspended":   reasonMetaSuspended,
		"meta-connect-error":     "",
		"":                       "",
	} {
		if got := metaRestriction(code); got != want {
			t.Errorf("metaRestriction(%q) = %q, want %q", code, got, want)
		}
	}
}

func TestAccountNeedsThePrimaryPhoneAfterTwelveQuietDays(t *testing.T) {
	probe := newPolicyProbe(t)
	const account = "60100000005"
	start := probe.clock.Now()

	// An account whose newest data is eleven days old is fine; at twelve it
	// asks for the phone, whatever the sockets say.
	probe.linked(account, start.Add(-11*24*time.Hour))
	if got := probe.status(account); got.State != accountOK {
		t.Fatalf("11 days quiet = %+v", got)
	}
	probe.clock.advance(24 * time.Hour)
	if got := probe.status(account); got.State != accountNeedsPrimaryPhone || got.Reason != reasonQuietSource || probe.held(account) {
		t.Fatalf("12 days quiet = %+v, held=%v (it warns, it does not stop sends)", got, probe.held(account))
	}
	// Connection bookkeeping is not data: keepalives only prove the socket.
	for _, bookkeeping := range []any{&events.Connected{}, &events.KeepAliveRestored{}, &events.KeepAliveTimeout{},
		&events.OfflineSyncCompleted{}, &events.Disconnected{}, &events.AppStateSyncComplete{}} {
		probe.observeWhatsApp(account, bookkeeping, func() {})
		if got := probe.status(account); got.State != accountNeedsPrimaryPhone {
			t.Fatalf("%T counted as data: %+v", bookkeeping, got)
		}
	}
	before := probe.hints.Load()
	probe.observeWhatsApp(account, &events.Message{}, func() {})
	if got := probe.status(account); got.State != accountOK {
		t.Fatalf("a message left the account at %+v", got)
	}
	if probe.hints.Load() != before+1 {
		t.Fatalf("data after a quiet spell sent %d hints, want 1", probe.hints.Load()-before)
	}
	// An account never linked through the policy, like a Messenger account,
	// is not quiet: there is no count to run.
	if got := probe.status("meta-account"); got.State != accountOK {
		t.Fatalf("unknown account = %+v", got)
	}
}

func TestPolicyStatusPutsRestrictionBeforeWaitingBeforeQuiet(t *testing.T) {
	probe := newPolicyProbe(t)
	const account = "60100000006"
	probe.linked(account, probe.clock.Now().Add(-13*24*time.Hour))
	if got := probe.status(account); got.State != accountNeedsPrimaryPhone {
		t.Fatalf("quiet = %+v", got)
	}
	probe.rateLimited(account)
	if got := probe.status(account); got.State != accountWaiting {
		t.Fatalf("waiting over quiet = %+v", got)
	}
	probe.restrict(account, reasonMetaCheckpoint, time.Time{})
	if got := probe.status(account); got.State != accountRestricted {
		t.Fatalf("restricted over waiting = %+v", got)
	}
}

func TestAccountStatusReadsThroughTheNativeBridge(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	request := func(fields map[string]any) string {
		base := map[string]any{"accountId": "60100000007"}
		for key, value := range fields {
			base[key] = value
		}
		return nativeRequest(t, runtime, base)
	}
	if got := callNative[accountStatus](t, runtime, "readAccountStatus", request(nil)); got.State != accountOK || got.Reason != nil || got.RetryAt != nil {
		t.Fatalf("fresh account = %+v", got)
	}
	runtime.policy.restrict("60100000007", "temporary_ban_101", time.Now().Add(time.Hour))
	got := callNative[accountStatus](t, runtime, "readAccountStatus", request(nil))
	if got.State != accountRestricted || got.Reason == nil || *got.Reason != "temporary_ban_101" || got.RetryAt == nil {
		t.Fatalf("restricted account = %+v", got)
	}
	if _, err := runtime.Call("readAccountStatus", request(map[string]any{"generation": "stale"})); err == nil {
		t.Fatal("a stale handle read an account status")
	}
}

func TestMetaBridgeStatesRestrictAndLiftTheAccount(t *testing.T) {
	runtime, _ := openMetaRuntime(t, "facebook_messenger")
	matrix, ok := runtime.bridge.Matrix.(*localmatrix.Connector)
	if !ok {
		t.Fatalf("matrix connector = %T", runtime.bridge.Matrix)
	}
	report := func(state status.BridgeStateEvent, code string) {
		t.Helper()
		if err := matrix.SendBridgeStatus(context.Background(), &status.BridgeState{StateEvent: state, RemoteID: "100", Error: status.BridgeStateErrorCode(code)}); err != nil {
			t.Fatal(err)
		}
	}
	report(status.StateBadCredentials, "fb-checkpoint-required")
	if got := runtime.policy.status("100"); got.State != accountRestricted || got.Reason != reasonMetaCheckpoint {
		t.Fatalf("after a checkpoint the account is %+v", got)
	}
	report(status.StateTransientDisconnect, "meta-transient-disconnect")
	if got := runtime.policy.status("100"); got.State != accountRestricted {
		t.Fatalf("a dropped socket lifted the restriction: %+v", got)
	}
	report(status.StateConnected, "")
	if got := runtime.policy.status("100"); got.State != accountOK {
		t.Fatalf("a connection did not lift the restriction: %+v", got)
	}
}
