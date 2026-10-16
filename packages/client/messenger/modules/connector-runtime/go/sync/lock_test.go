package sync

import (
	"context"
	"fmt"
	"net/http"
	"slices"
	stdsync "sync"
	"testing"
	"time"
)

func newTestLocks(t *testing.T, api *fakeAPI, clock Clock) (*locks, chats) {
	t.Helper()
	db, _ := openTestStore(t)
	client := &apiClient{origin: api.server.URL, appVersion: "1.2.3", session: "session=token", client: api.server.Client()}
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	store := chats{db: db}
	return &locks{held: map[string]*heldLock{}, api: client, chats: store, clock: clock, log: discardLog,
		changed: func() {}, base: ctx}, store
}

// waitForWaiter blocks until some goroutine waits on the fake clock.
func waitForWaiter(t *testing.T, clock *fakeClock) {
	t.Helper()
	select {
	case <-clock.added:
	case <-time.After(10 * time.Second):
		t.Fatal("nothing waited on the clock")
	}
}

func TestUploadLockRenewsUntilLostAndEndsItsWork(t *testing.T) {
	clock := newFakeClock(time.Date(2026, 10, 14, 9, 0, 0, 0, time.UTC))
	api := newFakeAPI(t, clock)
	api.registered[testChat.Key()] = true
	l, store := newTestLocks(t, api, clock)
	state, err := store.ensure(context.Background(), testChat)
	if err != nil {
		t.Fatal(err)
	}
	result, err := l.ensure(context.Background(), state)
	if err != nil || result.Outcome != lockHeld {
		t.Fatalf("ensure = %+v, %v", result, err)
	}
	saved, _, _ := store.read(context.Background(), testChat.Key())
	if saved.LockGeneration != 1 {
		t.Fatalf("lock generation not recorded: %+v", saved)
	}
	// The renewal runs at a third of the 30 s lease.
	waitForWaiter(t, clock)
	for renewal := 1; renewal <= 2; renewal++ {
		clock.Advance(10 * time.Second)
		waitForWaiter(t, clock)
		api.mu.Lock()
		renewed := 0
		for _, request := range api.requests {
			if request == http.MethodPut+" "+chatPath(testChat.Key(), "/upload-lock") {
				renewed++
			}
		}
		api.mu.Unlock()
		if renewed != renewal || result.Ctx.Err() != nil {
			t.Fatalf("renewal %d: %d renewals, lock ctx %v", renewal, renewed, result.Ctx.Err())
		}
	}
	api.mu.Lock()
	api.renewKind = "lost"
	api.mu.Unlock()
	clock.Advance(10 * time.Second)
	select {
	case <-result.Ctx.Done():
	case <-time.After(10 * time.Second):
		t.Fatal("a lost lock did not end the work holding it")
	}
	if l.count() != 0 {
		t.Fatal("a lost lock is still held")
	}
	waitUntil(t, func() bool {
		saved, _, _ := store.read(context.Background(), testChat.Key())
		return saved.LockGeneration == 0
	})
}

func TestARestartedServiceRenewsTheLockItRecorded(t *testing.T) {
	clock := newFakeClock(time.Date(2026, 10, 14, 9, 0, 0, 0, time.UTC))
	api := newFakeAPI(t, clock)
	api.registered[testChat.Key()] = true
	first, store := newTestLocks(t, api, clock)
	state, _ := store.ensure(context.Background(), testChat)
	if result, err := first.ensure(context.Background(), state); err != nil || result.Outcome != lockHeld {
		t.Fatalf("first ensure = %+v %v", result, err)
	}
	// A killed service leaves its lock recorded; acquiring again would wait for expiry.
	second := &locks{held: map[string]*heldLock{}, api: first.api, chats: store, clock: clock, log: discardLog,
		changed: func() {}, base: context.Background()}
	state, _, _ = store.read(context.Background(), testChat.Key())
	result, err := second.ensure(context.Background(), state)
	if err != nil || result.Outcome != lockHeld {
		t.Fatalf("restarted ensure = %+v %v", result, err)
	}
	api.mu.Lock()
	defer api.mu.Unlock()
	if api.lockGeneration[testChat.Key()] != 1 {
		t.Fatalf("the restart took a new generation: %d", api.lockGeneration[testChat.Key()])
	}
}

func TestABusyLockIsWaitedForUntilItsExpiry(t *testing.T) {
	clock := newFakeClock(time.Date(2026, 10, 14, 9, 0, 0, 0, time.UTC))
	api := newFakeAPI(t, clock)
	api.registered[testChat.Key()] = true
	api.otherDevice[testChat.Key()] = true
	l, store := newTestLocks(t, api, clock)
	state, _ := store.ensure(context.Background(), testChat)
	result, err := l.ensure(context.Background(), state)
	if err != nil || result.Outcome != lockBusy || !result.Due.Equal(clock.Now().Add(5*time.Second)) {
		t.Fatalf("busy ensure = %+v %v", result, err)
	}
	api.notEntitled[testChat.Key()] = true
	if result, err := l.ensure(context.Background(), state); err != nil || result.Outcome != lockNotEntitled {
		t.Fatalf("not entitled ensure = %+v %v", result, err)
	}
}

func waitUntil(t *testing.T, condition func() bool) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for !condition() {
		if time.Now().After(deadline) {
			t.Fatal("condition not met in time")
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestStoppingRightAfterAnItemStillReleasesItsLockOnTheServer(t *testing.T) {
	db, store := openTestStore(t)
	saveMessage(t, store, "m0", time.Now().Add(-time.Hour), "hello")
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	api.releaseGate, api.releaseStarted = make(chan struct{}), make(chan struct{}, 1)
	var logged stdsync.Mutex
	events := []string{}
	cfg := testConfig(db, api, clock)
	cfg.Log = func(event string, fields Fields) {
		logged.Lock()
		events = append(events, event+":"+fmt.Sprint(fields["kind"]))
		logged.Unlock()
	}
	service, _ := startTestService(t, cfg, store)
	select {
	case <-api.releaseStarted:
	case <-time.After(10 * time.Second):
		t.Fatal("the item's lock release never reached the API")
	}
	// The item is done and its release is in flight; the service stops now.
	stopped := make(chan struct{})
	go func() {
		service.Stop()
		close(stopped)
	}()
	waitUntil(t, func() bool { return service.ctx.Err() != nil })
	close(api.releaseGate)
	select {
	case <-stopped:
	case <-time.After(10 * time.Second):
		t.Fatal("Stop did not return")
	}
	api.mu.Lock()
	held := api.holds(testChat.Key())
	api.mu.Unlock()
	logged.Lock()
	released := slices.Contains(events, "sync.lock_released:ok")
	logged.Unlock()
	saved, _, err := service.chats.read(context.Background(), testChat.Key())
	if held || !released || err != nil || saved.LockGeneration != 0 {
		t.Fatalf("after Stop: held on the server %v, release answered %v, recorded generation %d (%v); events %v",
			held, released, saved.LockGeneration, err, events)
	}
}

func TestLanesWorkingOneChatAskForItsLockOnce(t *testing.T) {
	clock := newFakeClock(time.Date(2026, 10, 17, 9, 0, 0, 0, time.UTC))
	api := newFakeAPI(t, clock)
	api.registered[testChat.Key()] = true
	api.remember.lockGate, api.remember.lockStarted = make(chan struct{}), make(chan struct{}, 4)
	l, store := newTestLocks(t, api, clock)
	state, err := store.ensure(context.Background(), testChat)
	if err != nil {
		t.Fatal(err)
	}
	type asked struct {
		result lockResult
		err    error
	}
	answers := make(chan asked, 2)
	for range 2 {
		go func() {
			result, err := l.ensure(context.Background(), state)
			answers <- asked{result, err}
		}()
	}
	// The first lane's request is in flight; the second lane waits for its answer.
	select {
	case <-api.remember.lockStarted:
	case <-time.After(10 * time.Second):
		t.Fatal("no lane asked for the lock")
	}
	time.Sleep(50 * time.Millisecond)
	close(api.remember.lockGate)
	for range 2 {
		answer := <-answers
		if answer.err != nil || answer.result.Outcome != lockHeld {
			t.Fatalf("lock answer = %+v, %v", answer.result, answer.err)
		}
	}
	if posts := api.count("POST " + chatPath(testChat.Key(), "/upload-lock")); posts != 1 || l.count() != 1 {
		t.Fatalf("%d lock requests, %d locks held", posts, l.count())
	}
}
