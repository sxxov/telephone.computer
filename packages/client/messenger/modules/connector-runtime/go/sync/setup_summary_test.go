package sync

import (
	"context"
	"database/sql"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"
	"time"
)

// The setup summary the sync service sends the API (FT-08, setup_summary.go).

const summaryInterval = 10 * time.Second

func summaryConfig(db *sql.DB, api *fakeAPI, clock Clock) Config {
	cfg := testConfig(db, api, clock)
	cfg.Limits.SetupSummaryMinIntervalMS = int(summaryInterval.Milliseconds())
	return cfg
}

// awaitSummaries waits until the API has stored n summaries.
func awaitSummaries(t *testing.T, api *fakeAPI, n int) {
	t.Helper()
	deadline := time.Now().Add(15 * time.Second)
	for len(api.summaries()) < n {
		if time.Now().After(deadline) {
			t.Fatalf("%d summaries stored, want %d (%d requests)", len(api.summaries()), n, api.summaryRequests())
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// awaitCondition polls until condition holds.
func awaitCondition(t *testing.T, condition func() bool) {
	t.Helper()
	deadline := time.Now().Add(15 * time.Second)
	for !condition() {
		if time.Now().After(deadline) {
			t.Fatal("condition not met in time")
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// awaitSenderRested waits until the sender has taken the API's answer to its
// last send and has no summary due: the clock may then move without racing it.
func awaitSenderRested(t *testing.T, service *Service) {
	t.Helper()
	awaitCondition(t, func() bool {
		m := service.summary
		m.mu.Lock()
		defer m.mu.Unlock()
		return !m.last.IsZero() && (!m.dirty || m.parked)
	})
}

// settle gives a send that should not happen time to show itself.
func settle() { time.Sleep(80 * time.Millisecond) }

// awaitTimer waits until something waits on the clock: a sender owed a wait.
func awaitTimer(t *testing.T, clock *fakeClock) {
	t.Helper()
	deadline := time.Now().Add(15 * time.Second)
	for !clock.waiting() {
		if time.Now().After(deadline) {
			t.Fatal("nothing waits on the clock")
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// startSummaryService starts a service that sends summaries, waits for its
// first one and for the checklist to settle, and returns with the clock at the
// moment of the last send, so the next change is within the interval.
func startSummaryService(t *testing.T, mutate func(*Config)) (*Service, *fakeAPI, *fakeClock, *sql.DB) {
	t.Helper()
	db, store := openTestStore(t)
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	cfg := summaryConfig(db, api, clock)
	if mutate != nil {
		mutate(&cfg)
	}
	service, hints := startTestService(t, cfg, store)
	awaitFact(t, hints, db, clock, FactSyncRunning, StateDone, "")
	awaitSummaries(t, api, 1)
	awaitSenderRested(t, service)
	// Any summary the first passes still owe goes out at the interval.
	clock.Advance(summaryInterval)
	settle()
	awaitSenderRested(t, service)
	return service, api, clock, db
}

func report(t *testing.T, service *Service, fact FactID, state FactState, code string) {
	t.Helper()
	if err := service.ReportFact(context.Background(), Report{Fact: fact, State: state, Code: code}); err != nil {
		t.Fatal(err)
	}
}

// The first summary is the whole checklist of the connection, once the phone
// is a registered device, and nothing is sent again while nothing changes.
func TestTheServiceSendsItsChecklistOnceTheDeviceIsRegistered(t *testing.T) {
	_, api, clock, _ := startSummaryService(t, nil)
	stored := api.summaries()
	first := stored[0]
	if first["network"] != testChat.Network || len(summaryFacts(first)) != len(factOrder) {
		t.Fatalf("first summary = %v", first)
	}
	facts := summaryFacts(first)
	for id, want := range map[string]string{"signed_in": "done", "device_registered": "done", "chat_app_linked": "needs_user",
		"sync_running": "done", "push_registered": "working"} {
		if facts[id]["state"] != want {
			t.Errorf("%s = %v, want %s", id, facts[id]["state"], want)
		}
	}
	if code := facts["chat_app_linked"]["code"]; code != "link_chat_app" || facts["signed_in"]["code"] != nil {
		t.Errorf("codes = %v, %v", code, facts["signed_in"]["code"])
	}
	if _, err := time.Parse(time.RFC3339Nano, facts["device_registered"]["since"].(string)); err != nil {
		t.Errorf("since is not RFC 3339: %v", err)
	}
	before := api.summaryRequests()
	for range 5 {
		clock.Advance(30 * time.Minute)
		settle()
	}
	if after := api.summaryRequests(); after != before {
		t.Fatalf("%d more summary requests with nothing changed", after-before)
	}
}

// One fact changing state sends one summary, carrying that change, and no more.
func TestOneStateChangeSendsOneSummary(t *testing.T) {
	service, api, clock, _ := startSummaryService(t, nil)
	before := len(api.summaries())
	report(t, service, FactPushRegistered, StateDone, "")
	awaitSummaries(t, api, before+1)
	settle()
	clock.Advance(summaryInterval)
	settle()
	stored := api.summaries()
	if len(stored) != before+1 || api.summaryRequests() != before+1 {
		t.Fatalf("%d summaries stored in %d requests, want %d", len(stored), api.summaryRequests(), before+1)
	}
	if got := summaryFacts(stored[before])["push_registered"]["state"]; got != "done" {
		t.Fatalf("the summary carries push_registered %v", got)
	}
}

// A burst of changes inside the interval is one summary with the newest facts,
// sent when the interval ends.
func TestABurstOfChangesIsOneSummaryAtTheEndOfTheInterval(t *testing.T) {
	service, api, clock, _ := startSummaryService(t, nil)
	report(t, service, FactPushRegistered, StateDone, "")
	awaitSummaries(t, api, len(api.summaries())+1)
	before := api.summaryRequests()
	report(t, service, FactSpaceActive, StateWorking, "creating")
	report(t, service, FactSpaceActive, StateFailing, "provisioning_failed")
	report(t, service, FactSpaceActive, StateDone, "")
	report(t, service, FactFirstSuggestionReady, StateWorking, "generating")
	settle()
	if api.summaryRequests() != before {
		t.Fatalf("%d requests inside the interval", api.summaryRequests()-before)
	}
	awaitTimer(t, clock)
	clock.Advance(summaryInterval)
	awaitSummaries(t, api, len(api.summaries())+1)
	settle()
	clock.Advance(summaryInterval)
	settle()
	if api.summaryRequests() != before+1 {
		t.Fatalf("%d requests for the burst, want 1", api.summaryRequests()-before)
	}
	newest := summaryFacts(api.summaries()[len(api.summaries())-1])
	if newest["space_active"]["state"] != "done" || newest["first_suggestion_ready"]["code"] != "generating" {
		t.Fatalf("the summary is not the newest facts: %v", newest)
	}
}

// too_soon is answered with one trailing send after the wait the API named,
// and that send carries the newest facts.
func TestTooSoonSendsOneTrailingSummaryAfterTheNamedWait(t *testing.T) {
	service, api, clock, _ := startSummaryService(t, nil)
	api.mu.Lock()
	api.summary.script = []string{"too_soon:4000"}
	api.mu.Unlock()
	before, stored := api.summaryRequests(), len(api.summaries())
	report(t, service, FactPushRegistered, StateDone, "")
	deadline := time.Now().Add(15 * time.Second)
	for api.summaryRequests() == before {
		if time.Now().After(deadline) {
			t.Fatal("the summary was not sent")
		}
		time.Sleep(5 * time.Millisecond)
	}
	settle()
	if len(api.summaries()) != stored {
		t.Fatal("a refused summary was stored")
	}
	// A change during the wait is folded into the trailing send.
	report(t, service, FactSpaceActive, StateDone, "")
	awaitTimer(t, clock)
	clock.Advance(3999 * time.Millisecond)
	settle()
	if api.summaryRequests() != before+1 {
		t.Fatalf("sent before the named wait ended: %d requests", api.summaryRequests()-before)
	}
	clock.Advance(time.Millisecond)
	awaitSummaries(t, api, stored+1)
	settle()
	clock.Advance(time.Hour)
	settle()
	if api.summaryRequests() != before+2 {
		t.Fatalf("%d requests after too_soon, want the refused one and one trailing send", api.summaryRequests()-before)
	}
	facts := summaryFacts(api.summaries()[stored])
	if facts["push_registered"]["state"] != "done" || facts["space_active"]["state"] != "done" {
		t.Fatalf("the trailing summary is not the newest facts: %v", facts)
	}
}

// A trailing send that is refused too waits for the next change: no loop.
func TestTooSoonTwiceWaitsForTheNextChange(t *testing.T) {
	service, api, clock, _ := startSummaryService(t, nil)
	api.mu.Lock()
	api.summary.script = []string{"too_soon:3000", "too_soon:3000"}
	api.mu.Unlock()
	before, stored := api.summaryRequests(), len(api.summaries())
	report(t, service, FactPushRegistered, StateDone, "")
	awaitTimer(t, clock)
	clock.Advance(3 * time.Second)
	deadline := time.Now().Add(15 * time.Second)
	for api.summaryRequests() < before+2 {
		if time.Now().After(deadline) {
			t.Fatal("the trailing summary was not sent")
		}
		time.Sleep(5 * time.Millisecond)
	}
	for range 5 {
		clock.Advance(30 * time.Minute)
		settle()
	}
	if api.summaryRequests() != before+2 || len(api.summaries()) != stored {
		t.Fatalf("%d requests, %d stored: the sender looped", api.summaryRequests()-before, len(api.summaries())-stored)
	}
	report(t, service, FactSpaceActive, StateDone, "")
	awaitSummaries(t, api, stored+1)
}

// A request the network loses is sent again with the service's bounded
// backoff until the API stores it.
func TestALostSummaryIsSentAgainWithBackoff(t *testing.T) {
	service, api, clock, _ := startSummaryService(t, nil)
	api.mu.Lock()
	api.summary.script = []string{"drop", "drop"}
	api.mu.Unlock()
	before, stored := api.summaryRequests(), len(api.summaries())
	report(t, service, FactPushRegistered, StateDone, "")
	advanceUntil(t, clock, time.Second, func() bool { return len(api.summaries()) > stored })
	if got := api.summaryRequests() - before; got != 3 {
		t.Fatalf("%d requests for a summary lost twice, want 3", got)
	}
}

// An answer that stops the service (here, a session the API no longer knows)
// is recorded in the checklist and stops the sender: nothing retries.
func TestAnAnswerThatStopsTheServiceStopsTheSender(t *testing.T) {
	service, api, clock, _ := startSummaryService(t, nil)
	api.mu.Lock()
	api.summary.script = []string{"unauthenticated"}
	api.mu.Unlock()
	before := api.summaryRequests()
	report(t, service, FactPushRegistered, StateDone, "")
	awaitCondition(t, func() bool { return service.blockedState() == "signed_out" })
	for range 3 {
		clock.Advance(time.Hour)
		report(t, service, FactSpaceActive, StateDone, "")
		settle()
	}
	if got := api.summaryRequests() - before; got != 1 {
		t.Fatalf("%d summary requests after the service was stopped by an answer, want 1", got)
	}
}

// Nothing is sent before the phone is a registered device, and the first
// summary goes once it is.
func TestNoSummaryIsSentWhileTheDeviceIsUnregistered(t *testing.T) {
	db, store := openTestStore(t)
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	api.mu.Lock()
	api.device.failures = 2
	api.mu.Unlock()
	_, hints := startTestService(t, summaryConfig(db, api, clock), store)
	awaitFact(t, hints, db, clock, FactDeviceRegistered, StateFailing, codeRequestFailed)
	settle()
	if got := api.summaryRequests(); got != 0 {
		t.Fatalf("%d summary requests before the device was registered", got)
	}
	advanceUntil(t, clock, time.Second, func() bool { return len(api.summaries()) >= 1 })
	if got := summaryFacts(api.summaries()[0])["device_registered"]["state"]; got != "done" {
		t.Fatalf("the first summary has device_registered %v", got)
	}
}

// The API says the phone is not registered: the device fact registers it again
// and only then is the summary sent. The registration moves facts of its own,
// so a further summary may follow, but none goes out in between.
func TestDeviceRegistrationRequiredWaitsForTheDeviceFact(t *testing.T) {
	service, api, clock, _ := startSummaryService(t, nil)
	api.mu.Lock()
	api.unregisteredDevice = true
	api.mu.Unlock()
	stored, mark := len(api.summaries()), len(requestsOf(api))
	report(t, service, FactPushRegistered, StateDone, "")
	awaitSummaries(t, api, stored+1)
	clock.Advance(summaryInterval)
	settle()
	if got := api.deviceRequests(); len(got) != 2 {
		t.Fatalf("device requests = %v, want the registration and one more", got)
	}
	var order []string
	for _, request := range requestsOf(api)[mark:] {
		if strings.Contains(request, "setup") || strings.HasSuffix(request, "/v2/devices") {
			order = append(order, request)
		}
	}
	const put, post = "PUT /v2/devices/self/setup", "POST /v2/devices"
	if len(order) < 3 || order[0] != put || order[1] != post || order[2] != put {
		t.Fatalf("the requests were %v, want the refused summary, the registration, then the summary", order)
	}
	if facts := summaryFacts(api.summaries()[stored]); facts["device_registered"]["state"] != "done" {
		t.Fatalf("the summary sent after the registration = %v", facts["device_registered"])
	}
}

// A fact that crosses its budget changes `stuck` with no event of its own, and
// the summary says so when it does.
func TestAFactPastItsBudgetIsSentAsStuck(t *testing.T) {
	service, api, clock, _ := startSummaryService(t, nil)
	report(t, service, FactPushRegistered, StateWorking, "registering")
	awaitSummaries(t, api, len(api.summaries())+1)
	last := summaryFacts(api.summaries()[len(api.summaries())-1])["push_registered"]
	if last["stuck"] != false || last["budgetMs"] != float64(setupBudgetPush.Milliseconds()) {
		t.Fatalf("the working fact = %v", last)
	}
	stored := len(api.summaries())
	advanceUntil(t, clock, 30*time.Second, func() bool { return len(api.summaries()) > stored })
	settle()
	clock.Advance(time.Hour)
	settle()
	if got := len(api.summaries()) - stored; got != 1 {
		t.Fatalf("%d summaries for one fact going stuck, want 1", got)
	}
	got := summaryFacts(api.summaries()[stored])["push_registered"]
	if got["stuck"] != true || got["state"] != "working" {
		t.Fatalf("the fact past its budget = %v", got)
	}
}

// Nothing is sent when the limits ask for none.
func TestNoSummaryIsSentWithoutAnInterval(t *testing.T) {
	db, store := openTestStore(t)
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	_, hints := startTestService(t, testConfig(db, api, clock), store)
	awaitFact(t, hints, db, clock, FactSyncRunning, StateDone, "")
	settle()
	if api.summaryRequests() != 0 {
		t.Fatalf("%d summary requests with no interval", api.summaryRequests())
	}
}

// What leaves the phone is the contract's shape and nothing else: a count under
// a name the contract does not allow, a code that is not a code and a count
// the JSON number cannot hold are left out. The same body is the fixture
// tests/common/contracts/device-setup-sync.unit.test.ts reads through the
// TypeScript contract.
func TestTheSummaryIsExactlyTheContractsShape(t *testing.T) {
	at := time.Date(2026, 10, 17, 8, 0, 0, 0, time.UTC)
	facts := []Fact{
		{ID: FactSignedIn, State: StateDone, Code: "ignored_when_done", Since: at, Counts: []Count{}},
		{ID: FactHistoryReceived, State: StateWorking, Code: HistoryReceiving, Since: at.Add(62500 * time.Millisecond),
			Budget: 10 * time.Minute, Counts: []Count{{"conversations", 312}, {"chats", 120}, {"Mum's chat", 5},
				{"negative", -1}, {"too_big", 1 << 60}, {"", 1}}},
		{ID: FactChatsRegistered, State: StateFailing, Code: "Waiting For Mum", Since: at.Add(-8 * time.Hour).In(time.FixedZone("x", 8*3600)),
			Budget: 5 * time.Minute, Stuck: true, Counts: []Count{{"registered", 1<<53 - 1}}},
	}
	body, ok := buildSummary("whatsapp", facts)
	if !ok {
		t.Fatal("no summary")
	}
	encoded, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	var got any
	if err := json.Unmarshal(encoded, &got); err != nil {
		t.Fatal(err)
	}
	_, source, _, _ := runtime.Caller(0)
	root := filepath.Join(filepath.Dir(source), "..", "..", "..", "..", "..", "..", "..")
	golden, err := os.ReadFile(filepath.Join(root, "tests", "fixtures", "setup-summary.json"))
	if err != nil {
		t.Fatal(err)
	}
	var want any
	if err := json.Unmarshal(golden, &want); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("summary = %s\nwant %s", encoded, golden)
	}
	if _, ok := buildSummary("What App", facts); ok {
		t.Fatal("a network that is not an enum value was summarised")
	}
	if _, ok := buildSummary("whatsapp", nil); ok {
		t.Fatal("an empty checklist was summarised")
	}
}
