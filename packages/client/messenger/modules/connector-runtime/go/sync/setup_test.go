package sync

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

// readFacts reads the checklist as the app does, from the database.
func readFacts(t *testing.T, db *sql.DB, clock Clock) map[FactID]Fact {
	t.Helper()
	facts, err := ReadSetup(context.Background(), db, clock.Now(), true, clock.Now())
	if err != nil {
		t.Fatal(err)
	}
	found := map[FactID]Fact{}
	for _, fact := range facts {
		found[fact.ID] = fact
	}
	return found
}

// awaitFact waits on status hints until the fact is in the state and code.
func awaitFact(t *testing.T, hints chan struct{}, db *sql.DB, clock Clock, id FactID, state FactState, code string) Fact {
	t.Helper()
	awaitStatus(t, hints, func() bool {
		fact := readFacts(t, db, clock)[id]
		return fact.State == state && fact.Code == code
	})
	return readFacts(t, db, clock)[id]
}

// saveChat saves one message in the chat of portal.
func saveChat(t *testing.T, store *localmatrix.Store, portal, id string, sent time.Time) {
	t.Helper()
	_, err := saveRetrying(store, localmatrix.InboundMessage{
		Network: testChat.Network, AccountID: testChat.AccountID, PortalID: portal, ReceiverID: testChat.AccountID,
		MessageID: id, PartID: "", RevisionID: "0", SenderID: "peer", SourceTime: sent, Text: "text " + id,
	})
	if err != nil {
		t.Fatal(err)
	}
}

// countPasses makes the service count its checklist passes: every pass asks
// whether a chat app is linked twice, as the two facts that read it run.
func countPasses(cfg *Config) func() int {
	var calls atomic.Int64
	cfg.Linked = func(context.Context) (bool, error) {
		calls.Add(1)
		return false, nil
	}
	return func() int { return int(calls.Load() / 2) }
}

// awaitPasses moves the clock on, while something waits on it, until the
// service has made n passes in all.
func awaitPasses(t *testing.T, clock *fakeClock, passes func() int, n int) {
	t.Helper()
	advanceUntil(t, clock, 2*setupNotifyGap, func() bool { return passes() >= n })
}

// assertNoPolling moves the clock a long way on and checks that the service
// asks the API nothing more: nothing runs on a period.
func assertNoPolling(t *testing.T, clock *fakeClock, api *fakeAPI) {
	t.Helper()
	before := len(requestsOf(api))
	for range 5 {
		clock.Advance(30 * time.Minute)
		time.Sleep(10 * time.Millisecond)
	}
	time.Sleep(50 * time.Millisecond)
	if after := requestsOf(api); len(after) != before {
		t.Fatalf("the service asked %v with nothing to ask for", after[before:])
	}
}

func requestsOf(api *fakeAPI) []string {
	api.mu.Lock()
	defer api.mu.Unlock()
	return append([]string(nil), api.requests...)
}

// A service started on an opened runtime with no linked account runs the
// account facts: signed in from the session, the device registered. It asks
// for the chat app to be linked, and neither errors nor tries any queue work.
func TestAServiceWithNoLinkedAccountRegistersTheDeviceAndAsksForALink(t *testing.T) {
	db, store := openTestStore(t)
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	awaitFact(t, hints, db, clock, FactDeviceRegistered, StateDone, "")
	// sync running is the last fact of a pass.
	awaitFact(t, hints, db, clock, FactSyncRunning, StateDone, "")
	facts := readFacts(t, db, clock)
	for id, want := range map[FactID][2]string{
		FactSignedIn: {"done", ""}, FactDeviceRegistered: {"done", ""}, FactChatAppLinked: {"needs_user", "link_chat_app"},
		FactHistoryReceived: {"working", "not_linked"}, FactChatsRegistered: {"done", ""}, FactSyncRunning: {"done", ""},
		FactPushRegistered: {"working", "not_reported"}, FactSpaceActive: {"working", "not_reported"},
		FactFirstSuggestionReady: {"working", "not_reported"},
	} {
		if got := facts[id]; string(got.State) != want[0] || got.Code != want[1] {
			t.Errorf("%s = %s/%q, want %s/%q", id, got.State, got.Code, want[0], want[1])
		}
	}
	if len(facts) != len(factOrder) {
		t.Fatalf("%d facts read, want %d", len(facts), len(factOrder))
	}
	if ids, models := api.deviceRequests(), api.device.models; len(ids) != 1 || ids[0] != testInstallation || models[0] != "Test Phone" {
		t.Fatalf("device requests = %v, models %v", ids, models)
	}
	// Nothing was asked of the queue: no chat registered, locked, enqueued or streamed.
	for _, request := range requestsOf(api) {
		if request != "POST /v2/devices" && request != "GET /v2/memories/remember" {
			t.Errorf("a service with no account made %s", request)
		}
	}
	status, err := service.Status(context.Background())
	if err != nil || status.State != "running" || status.Queued != 0 || status.Failed != 0 || status.LastError != "" {
		t.Fatalf("status = %+v, %v", status, err)
	}
	assertNoPolling(t, clock, api)
}

// A fact already true costs no request on any trigger, and one that is not is
// run again on each hard trigger, whatever its backoff.
func TestEveryTriggerRepairsAMissingFactAndAFactAlreadyTrueCostsNothing(t *testing.T) {
	db, store := openTestStore(t)
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	api.device.failures = 2
	cfg := testConfig(db, api, clock)
	passes := countPasses(&cfg)
	service, hints := startTestService(t, cfg, store)
	first := awaitFact(t, hints, db, clock, FactDeviceRegistered, StateFailing, codeRequestFailed)
	if first.Budget != setupBudgetDevice || first.Stuck {
		t.Fatalf("a device failing for a moment = %+v", first)
	}
	// The network came back, as the app tells the service: no waiting out the backoff.
	service.Resume()
	waitUntil(t, func() bool { return len(api.deviceRequests()) == 2 })
	service.Resume()
	awaitFact(t, hints, db, clock, FactDeviceRegistered, StateDone, "")
	done := len(api.deviceRequests())
	if done != 3 {
		t.Fatalf("device requests = %d, want 3 (two failed, one registered)", done)
	}
	// Every trigger again: the facts are true and cost nothing.
	before := passes()
	for range 5 {
		service.Resume()
		service.Notify(testChat.Key())
	}
	awaitPasses(t, clock, passes, before+1)
	if got := len(api.deviceRequests()); got != done {
		t.Fatalf("a registered device cost %d more requests", got-done)
	}
	if puts := api.count("PUT /v2/chats"); puts != 0 {
		t.Fatalf("no chat is local, yet %d registrations were made", puts)
	}
}

// A failing fact retries with bounded backoff on the injected clock, doubling,
// and nothing runs on a period.
func TestAFailingFactRetriesWithBoundedBackoff(t *testing.T) {
	db, store := openTestStore(t)
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	api.device.failures = 3
	_, hints := startTestService(t, testConfig(db, api, clock), store)
	awaitFact(t, hints, db, clock, FactDeviceRegistered, StateFailing, codeRequestFailed)
	started := clock.Now()
	for attempt, wait := range []time.Duration{time.Second, 2 * time.Second, 4 * time.Second} {
		due := started.Truncate(time.Millisecond)
		if attempt > 0 {
			due = clock.Now().Truncate(time.Millisecond)
		}
		if !clock.hasWaiter(due.Add(wait)) && !waitFor(func() bool { return clock.hasWaiter(due.Add(wait)) }) {
			t.Fatalf("attempt %d: no timer %v ahead", attempt+1, wait)
		}
		// Just short of the backoff nothing is asked.
		clock.Advance(wait - time.Millisecond)
		time.Sleep(20 * time.Millisecond)
		if got := len(api.deviceRequests()); got != attempt+1 {
			t.Fatalf("attempt %d: %d requests before its backoff ended", attempt+1, got)
		}
		clock.Advance(time.Millisecond)
		waitUntil(t, func() bool { return len(api.deviceRequests()) == attempt+2 })
	}
	awaitFact(t, hints, db, clock, FactDeviceRegistered, StateDone, "")
	var attempts int
	if err := db.QueryRow(`SELECT attempts FROM sync_setup_fact WHERE fact = 'device_registered'`).Scan(&attempts); err != nil || attempts != 0 {
		t.Fatalf("attempts after the success = %d, %v", attempts, err)
	}
}

func waitFor(condition func() bool) bool {
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if condition() {
			return true
		}
		time.Sleep(5 * time.Millisecond)
	}
	return false
}

// No answer halts the service. The session ending turns signed in to
// needs_user; the lanes wait without burning an item's attempts, and the
// service goes on answering the app.
func TestAnUnauthenticatedAnswerMakesSignedInNeedTheUserAndHaltsNothing(t *testing.T) {
	db, store := openTestStore(t)
	saveMessage(t, store, "m0", time.Now().Add(-time.Hour), "hello")
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	cfg := testConfig(db, api, clock)
	cfg.Session = "session=ended"
	service, hints := startTestService(t, cfg, store)
	fact := awaitFact(t, hints, db, clock, FactSignedIn, StateNeedsUser, codeSessionEnded)
	if fact.Budget != 0 || fact.Stuck {
		t.Fatalf("a fact that waits for the person = %+v", fact)
	}
	awaitFact(t, hints, db, clock, FactSyncRunning, StateWorking, codeWaitingForSignIn)
	for range 3 {
		if err := service.Resume(); err != nil {
			t.Fatal(err)
		}
	}
	time.Sleep(50 * time.Millisecond)
	var attempts int
	if err := db.QueryRow(`SELECT COALESCE(max(attempts), 0) FROM sync_queue`).Scan(&attempts); err != nil || attempts != 0 {
		t.Fatalf("an item burned %d attempts on a dead session, %v", attempts, err)
	}
	if state := stateOf(service); state != "signed_out" {
		t.Fatalf("state = %s", state)
	}
	assertNoPolling(t, clock, api)
}

// An app too old for the API is needs_user with "update the app", on the
// fact that says the lanes run.
func TestAnUpgradeRequiredAnswerAsksTheUserToUpdateTheApp(t *testing.T) {
	db, store := openTestStore(t)
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	api.upgradeRequired = true
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	awaitFact(t, hints, db, clock, FactSyncRunning, StateNeedsUser, codeUpdateApp)
	if state := stateOf(service); state != "upgrade_required" {
		t.Fatalf("state = %s", state)
	}
	assertNoPolling(t, clock, api)
}

// The phone is registered, then the API forgets it: the first upload is
// answered device_registration_required. The service runs the device fact
// again and carries on, without a hint from the app, and the item does not
// burn an attempt.
func TestDeviceRegistrationRequiredOnTheFirstUploadRunsTheDeviceFactAgain(t *testing.T) {
	db, store := openTestStore(t)
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	awaitFact(t, hints, db, clock, FactDeviceRegistered, StateDone, "")
	api.mu.Lock()
	api.unregisteredDevice = true
	api.mu.Unlock()
	saveMessage(t, store, "m0", time.Now().Add(-time.Hour), "hello")
	release := "DELETE " + chatPath(testChat.Key(), "/upload-lock")
	advanceUntil(t, clock, 10*time.Second, func() bool { return itemsIn(t, db, "done") == 1 && api.count(release) == 1 })
	if got := len(api.deviceRequests()); got != 2 {
		t.Fatalf("device requests = %d, want the registration and one more", got)
	}
	if windows := api.received(); len(windows) != 1 || windows[0][0]["text"] != "hello" {
		t.Fatalf("streamed windows = %v", windows)
	}
	if state := stateOf(service); state != "running" {
		t.Fatalf("state = %s", state)
	}
	if got := readFacts(t, db, clock)[FactDeviceRegistered]; got.State != StateDone {
		t.Fatalf("device fact = %+v", got)
	}
}

// Every chat the local database holds is registered, a page at a time, as a
// fact of its own; a registered chat costs no request again.
func TestEveryLocalChatIsRegisteredAPageAtATime(t *testing.T) {
	db, store := openTestStore(t)
	sent := time.Now().Add(-time.Hour)
	for index := range 250 {
		saveChat(t, store, fmt.Sprintf("chat-%03d", index), "m0", sent)
	}
	// Windows are not due yet, so the queue leaves the chats to the fact.
	clock := newFakeClock(time.Now().Add(-time.Minute))
	api := newFakeAPI(t, clock)
	cfg := testConfig(db, api, clock)
	passes := countPasses(&cfg)
	service, hints := startTestService(t, cfg, store)
	fact := awaitFact(t, hints, db, clock, FactChatsRegistered, StateDone, "")
	if puts := api.count("PUT /v2/chats"); puts != 3 {
		t.Fatalf("registrations = %d, want 3 pages of at most 100", puts)
	}
	if len(fact.Counts) != 2 || fact.Counts[0] != (Count{"registered", 250}) || fact.Counts[1] != (Count{"pending", 0}) {
		t.Fatalf("counts = %v", fact.Counts)
	}
	before := passes()
	for range 3 {
		service.Resume()
	}
	awaitPasses(t, clock, passes, before+1)
	if puts := api.count("PUT /v2/chats"); puts != 3 {
		t.Fatalf("registered chats cost %d more registrations", puts-3)
	}
}

// The network is gone while chats register: the fact fails with the reason
// and retries when the app says the network is back.
func TestChatsFailToRegisterWhileTheNetworkIsGoneAndRecoverWhenItIsBack(t *testing.T) {
	db, store := openTestStore(t)
	saveMessage(t, store, "m0", time.Now().Add(-time.Hour), "hello")
	// Windows are not due yet, so the queue leaves the chats to the fact.
	clock := newFakeClock(time.Now().Add(-time.Minute))
	api := newFakeAPI(t, clock)
	api.chatFault = func(n int) bool { return n <= 2 }
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	fact := awaitFact(t, hints, db, clock, FactChatsRegistered, StateFailing, codeRequestFailed)
	if fact.Budget != setupBudgetChats || len(fact.Counts) != 2 || fact.Counts[1].Value != 1 {
		t.Fatalf("chats failing = %+v", fact)
	}
	// The history fact needs no network: it goes on counting what arrived.
	if got := readFacts(t, db, clock)[FactDeviceRegistered]; got.State != StateDone {
		t.Fatalf("device fact = %+v", got)
	}
	service.Resume()
	waitUntil(t, func() bool { return api.count("PUT /v2/chats") == 2 })
	service.Resume()
	awaitFact(t, hints, db, clock, FactChatsRegistered, StateDone, "")
	if strings.Contains(fmt.Sprint(requestsOf(api)), "upload-lock") && itemsIn(t, db, "failed") != 0 {
		t.Fatal("a failed registration failed an item")
	}
}
