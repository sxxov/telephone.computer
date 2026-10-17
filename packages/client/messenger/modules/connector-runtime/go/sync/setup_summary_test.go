package sync

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"
	"time"
)

// The setup summary the sync service sends the API (FT-08, setup_summary.go).
//
// The sender's tests run on the injected clock and on events, never on wall
// time. A rig runs the sender alone (no reconciler), so the test is the only
// thing that changes a fact or the clock. It waits for the sender's own log
// lines (an outcome per request) and for the timer the sender sets on the fake
// clock, at the exact time it owes, before it moves the clock; a test that
// asserts "nothing was sent" asserts what the clock and the sender's state
// forbid, not what a pause failed to show. The wall-clock deadlines below only
// end a test that would otherwise hang.

const (
	summaryInterval = 10 * time.Second
	hangGuard       = 20 * time.Second
)

// summaryRig is one sender on a fake clock and a fake API.
type summaryRig struct {
	t       *testing.T
	service *Service
	api     *fakeAPI
	clock   *fakeClock
	db      *sql.DB
	events  chan loggedLine
}

func summaryConfig(db *sql.DB, api *fakeAPI, clock Clock) Config {
	cfg := testConfig(db, api, clock)
	cfg.Limits.SetupSummaryMinIntervalMS = int(summaryInterval.Milliseconds())
	return cfg
}

// captureLog gives a config a logger that keeps every line for the test.
func captureLog(cfg *Config) chan loggedLine {
	events := make(chan loggedLine, 4096)
	cfg.Log = func(event string, fields Fields) {
		select {
		case events <- loggedLine{event: event, fields: fields}:
		default:
		}
	}
	return events
}

// newSummaryRig builds a service with only its sender to run: a registered
// device, a fake API that keeps the real bound, and a checklist the test fills.
func newSummaryRig(t *testing.T) *summaryRig {
	t.Helper()
	clock := newFakeClock(time.Date(2026, 10, 17, 9, 0, 0, 0, time.UTC))
	return newSummaryRigOn(t, newFakeAPI(t, clock), clock, testChat.Network)
}

// newSummaryRigOn is a rig for one network's connection of a phone whose other
// connections share its API and clock.
func newSummaryRigOn(t *testing.T, api *fakeAPI, clock *fakeClock, network string) *summaryRig {
	t.Helper()
	db, _ := openTestStore(t)
	cfg := summaryConfig(db, api, clock)
	cfg.Network = network
	events := captureLog(&cfg)
	cfg.OnStatus, cfg.OnSetup = func() {}, func([]FactID) {}
	ctx, cancel := context.WithCancel(context.Background())
	service := &Service{cfg: cfg, clock: clock, log: cfg.Log, ctx: ctx, cancel: cancel,
		api: &apiClient{origin: cfg.Origin, appVersion: cfg.AppVersion, session: cfg.Session, client: &http.Client{}}}
	service.setup.trigger.wake = make(chan struct{}, 1)
	service.setup.deviceVerified.Store(true)
	t.Cleanup(func() {
		cancel()
		service.workers.Wait()
	})
	return &summaryRig{t: t, service: service, api: api, clock: clock, db: db, events: events}
}

// put writes a fact's row as the reconciler does, and says nothing of it.
func (r *summaryRig) put(id FactID, state FactState, code string, counts ...Count) {
	r.t.Helper()
	ctx := context.Background()
	rows, err := readFactRows(ctx, r.db)
	if err != nil {
		r.t.Fatal(err)
	}
	prev, found := rows[id]
	if counts == nil {
		counts = []Count{}
	}
	row, _ := settleRow(prev, found, id, factResult{State: state, Code: code, Counts: counts, Hold: true}, r.clock.Now())
	if err := putFactRow(ctx, r.db, row); err != nil {
		r.t.Fatal(err)
	}
}

// set is put and the hint the reconciler and the app's reports give: a fact changed.
func (r *summaryRig) set(id FactID, state FactState, code string, counts ...Count) {
	r.t.Helper()
	r.put(id, state, code, counts...)
	r.service.cfg.OnSetup([]FactID{id})
}

// start runs the sender, whose first summary is due at once.
func (r *summaryRig) start() { r.service.startSummary() }

// firstSummary starts the sender on a checklist of a signed-in, registered
// device with no chat app linked, and returns once the API stored the first
// summary and the sender took its answer: the clock is at its time.
func (r *summaryRig) firstSummary() {
	r.t.Helper()
	r.put(FactSignedIn, StateDone, "")
	r.put(FactDeviceRegistered, StateDone, "")
	r.put(FactChatAppLinked, StateNeedsUser, "link_chat_app")
	r.start()
	r.outcome("sync.summary_sent")
}

func (r *summaryRig) script(steps ...string) {
	r.api.mu.Lock()
	r.api.summary.script = steps
	r.api.mu.Unlock()
}

func (r *summaryRig) advance(d time.Duration) { r.clock.Advance(d) }

// outcome waits for the sender's next outcome line, which must be want.
func (r *summaryRig) outcome(want string) loggedLine {
	r.t.Helper()
	deadline := time.After(hangGuard)
	for {
		select {
		case line := <-r.events:
			switch line.event {
			case "sync.summary_sent", "sync.summary_deferred", "sync.summary_failed", "sync.blocked", "sync.unblocked":
				if line.event != want {
					r.t.Fatalf("the sender logged %s %v, want %s", line.event, line.fields, want)
				}
				return line
			}
		case <-deadline:
			r.t.Fatalf("no %s line", want)
		}
	}
}

// awaitTimer waits until something waits on the clock for exactly at: the
// sender, owed that wait, has gone to sleep until then.
func awaitTimer(t *testing.T, clock *fakeClock, at time.Time) {
	t.Helper()
	deadline := time.After(hangGuard)
	for !clock.hasWaiter(at) {
		select {
		case <-clock.added:
		case <-deadline:
			t.Fatalf("nothing waits on the clock for %v", at)
		}
	}
}

// requests is how many summary requests the API received.
func (r *summaryRig) requests() int { return r.api.summaryRequests() }

// quiet moves the clock a long way and checks that nothing more is sent.
func (r *summaryRig) quiet(want int) {
	r.t.Helper()
	for range 5 {
		r.advance(30 * time.Minute)
	}
	if got := r.requests(); got != want {
		r.t.Fatalf("%d summary requests, want %d", got, want)
	}
}

// The first summary is the whole checklist of the connection, and nothing is
// sent again while nothing changes.
func TestTheSenderSendsTheWholeChecklistAndThenNothingUntilAFactChanges(t *testing.T) {
	r := newSummaryRig(t)
	r.firstSummary()
	first := r.api.summaries()[0]
	facts := summaryFacts(first)
	if first["network"] != testChat.Network || len(facts) != len(factOrder) {
		t.Fatalf("first summary = %v", first)
	}
	for id, want := range map[string]string{"signed_in": "done", "device_registered": "done", "chat_app_linked": "needs_user",
		"push_registered": "working"} {
		if facts[id]["state"] != want {
			t.Errorf("%s = %v, want %s", id, facts[id]["state"], want)
		}
	}
	if facts["chat_app_linked"]["code"] != "link_chat_app" || facts["signed_in"]["code"] != nil {
		t.Errorf("codes = %v, %v", facts["chat_app_linked"]["code"], facts["signed_in"]["code"])
	}
	if since, err := time.Parse(time.RFC3339Nano, facts["device_registered"]["since"].(string)); err != nil || !since.Equal(r.clock.Now()) {
		t.Errorf("since = %v, %v", facts["device_registered"]["since"], err)
	}
	r.quiet(1)
}

// A phone has a connection for each network, and each sends its own summary at
// start: the API holds each network to its own interval, so all three land, with
// no refusal to retry.
func TestAPhonesConnectionsAllLandTheirSummaries(t *testing.T) {
	clock := newFakeClock(time.Date(2026, 10, 17, 9, 0, 0, 0, time.UTC))
	api := newFakeAPI(t, clock)
	networks := []string{"whatsapp", "facebook_messenger", "instagram"}
	rigs := make([]*summaryRig, len(networks))
	for index, network := range networks {
		rigs[index] = newSummaryRigOn(t, api, clock, network)
		rigs[index].put(FactSignedIn, StateDone, "")
		rigs[index].put(FactDeviceRegistered, StateDone, "")
	}
	for _, rig := range rigs {
		rig.start()
	}
	for _, rig := range rigs {
		rig.outcome("sync.summary_sent")
	}
	landed := map[any]bool{}
	for _, body := range api.summaries() {
		landed[body["network"]] = true
	}
	if got := api.summaryRequests(); got != len(networks) || len(landed) != len(networks) {
		t.Fatalf("%d requests, summaries of %v", got, landed)
	}
}

// One fact changing state sends one summary, carrying that change, and no more.
func TestOneStateChangeSendsOneSummary(t *testing.T) {
	r := newSummaryRig(t)
	r.firstSummary()
	r.advance(summaryInterval)
	r.set(FactPushRegistered, StateDone, "")
	r.outcome("sync.summary_sent")
	r.quiet(2)
	if got := summaryFacts(r.api.summaries()[1])["push_registered"]["state"]; got != "done" {
		t.Fatalf("the summary carries push_registered %v", got)
	}
}

// A burst of changes inside the interval is one summary with the newest facts,
// sent when the interval ends and not before.
func TestABurstOfChangesIsOneSummaryAtTheEndOfTheInterval(t *testing.T) {
	r := newSummaryRig(t)
	r.firstSummary()
	sent := r.clock.Now()
	r.set(FactPushRegistered, StateDone, "")
	r.set(FactSpaceActive, StateWorking, "creating")
	r.set(FactSpaceActive, StateFailing, "provisioning_failed")
	r.set(FactSpaceActive, StateDone, "")
	r.set(FactFirstSuggestionReady, StateWorking, "generating")
	awaitTimer(t, r.clock, sent.Add(summaryInterval))
	r.advance(summaryInterval - time.Millisecond)
	if got := r.requests(); got != 1 {
		t.Fatalf("%d requests inside the interval, want the first only", got)
	}
	r.advance(time.Millisecond)
	r.outcome("sync.summary_sent")
	r.quiet(2)
	newest := summaryFacts(r.api.summaries()[1])
	if newest["push_registered"]["state"] != "done" || newest["space_active"]["state"] != "done" ||
		newest["first_suggestion_ready"]["code"] != "generating" {
		t.Fatalf("the summary is not the newest facts: %v", newest)
	}
}

// too_soon is answered with one trailing send after the wait the API named,
// and that send carries the newest facts, changes made during the wait included.
func TestTooSoonSendsOneTrailingSummaryAfterTheNamedWait(t *testing.T) {
	r := newSummaryRig(t)
	r.firstSummary()
	r.advance(summaryInterval)
	refused := r.clock.Now()
	r.script("too_soon:4000")
	r.set(FactPushRegistered, StateDone, "")
	if wait := r.outcome("sync.summary_deferred").fields["durationMs"]; wait != int64(4000) {
		t.Fatalf("deferred for %v ms", wait)
	}
	r.set(FactSpaceActive, StateDone, "")
	awaitTimer(t, r.clock, refused.Add(4*time.Second))
	r.advance(4*time.Second - time.Millisecond)
	if got := r.requests(); got != 2 || len(r.api.summaries()) != 1 {
		t.Fatalf("%d requests, %d stored before the named wait ended", got, len(r.api.summaries()))
	}
	r.advance(time.Millisecond)
	r.outcome("sync.summary_sent")
	r.quiet(3)
	facts := summaryFacts(r.api.summaries()[1])
	if facts["push_registered"]["state"] != "done" || facts["space_active"]["state"] != "done" {
		t.Fatalf("the trailing summary is not the newest facts: %v", facts)
	}
}

// A trailing send that is refused too waits for the next change: no loop.
func TestTooSoonTwiceWaitsForTheNextChange(t *testing.T) {
	r := newSummaryRig(t)
	r.firstSummary()
	r.advance(summaryInterval)
	r.script("too_soon:3000", "too_soon:3000")
	refused := r.clock.Now()
	r.set(FactPushRegistered, StateDone, "")
	r.outcome("sync.summary_deferred")
	awaitTimer(t, r.clock, refused.Add(3*time.Second))
	r.advance(3 * time.Second)
	r.outcome("sync.summary_deferred")
	r.quiet(3)
	r.set(FactSpaceActive, StateDone, "")
	r.outcome("sync.summary_sent")
	if got := r.requests(); got != 4 || len(r.api.summaries()) != 2 {
		t.Fatalf("%d requests, %d stored", got, len(r.api.summaries()))
	}
}

// An answer this version cannot read is sent again on the service's bounded
// backoff, 1 s then 2 s, until the API stores it.
func TestAnUnreadableAnswerIsSentAgainWithBackoff(t *testing.T) {
	r := newSummaryRig(t)
	r.firstSummary()
	r.advance(summaryInterval)
	failed := r.clock.Now()
	r.script("garbage", "garbage")
	r.set(FactPushRegistered, StateDone, "")
	if line := r.outcome("sync.summary_failed"); line.fields["code"] != codeUnsupportedAnswer || line.fields["attempts"] != 1 {
		t.Fatalf("first failure = %v", line.fields)
	}
	awaitTimer(t, r.clock, failed.Add(time.Second))
	r.advance(time.Second - time.Millisecond)
	if got := r.requests(); got != 2 {
		t.Fatalf("%d requests before the backoff ended", got)
	}
	r.advance(time.Millisecond)
	if line := r.outcome("sync.summary_failed"); line.fields["attempts"] != 2 {
		t.Fatalf("second failure = %v", line.fields)
	}
	awaitTimer(t, r.clock, failed.Add(3*time.Second))
	r.advance(2*time.Second - time.Millisecond)
	if got := r.requests(); got != 3 {
		t.Fatalf("%d requests before the second backoff ended", got)
	}
	r.advance(time.Millisecond)
	r.outcome("sync.summary_sent")
	r.quiet(4)
}

// An answer that stops the service (here, a session the API no longer knows)
// is recorded in the checklist and stops the sender: nothing retries.
func TestAnAnswerThatStopsTheServiceStopsTheSender(t *testing.T) {
	r := newSummaryRig(t)
	r.firstSummary()
	r.advance(summaryInterval)
	r.script("unauthenticated")
	r.set(FactPushRegistered, StateDone, "")
	if line := r.outcome("sync.blocked"); line.fields["kind"] != "unauthenticated" {
		t.Fatalf("blocked = %v", line.fields)
	}
	if r.service.blockedState() != "signed_out" {
		t.Fatalf("state = %q", r.service.blockedState())
	}
	for range 3 {
		r.advance(time.Hour)
		r.set(FactSpaceActive, StateDone, "")
	}
	r.quiet(2)
}

// Nothing is sent before the phone is a registered device, and the first
// summary goes the moment it is.
func TestNoSummaryIsSentWhileTheDeviceIsUnregistered(t *testing.T) {
	r := newSummaryRig(t)
	r.service.setup.deviceVerified.Store(false)
	r.put(FactSignedIn, StateDone, "")
	r.put(FactDeviceRegistered, StateWorking, "registering")
	r.start()
	r.set(FactChatAppLinked, StateNeedsUser, "link_chat_app")
	r.advance(summaryInterval)
	r.set(FactDeviceRegistered, StateFailing, codeRequestFailed)
	r.quiet(0)
	// The device fact registers the phone, as factDevice does, and says so.
	r.put(FactDeviceRegistered, StateDone, "")
	r.service.setup.deviceVerified.Store(true)
	r.service.cfg.OnSetup([]FactID{FactDeviceRegistered})
	r.outcome("sync.summary_sent")
	if got := summaryFacts(r.api.summaries()[0])["device_registered"]["state"]; got != "done" {
		t.Fatalf("the first summary has device_registered %v", got)
	}
	r.quiet(1)
}

// The API says the phone is not registered: the sender waits for the device
// fact, and sends once it has registered the phone again.
func TestDeviceRegistrationRequiredWaitsForTheDeviceFact(t *testing.T) {
	r := newSummaryRig(t)
	r.firstSummary()
	r.advance(summaryInterval)
	r.api.mu.Lock()
	r.api.unregisteredDevice = true
	r.api.mu.Unlock()
	r.set(FactPushRegistered, StateDone, "")
	if line := r.outcome("sync.blocked"); line.fields["kind"] != "device_registration_required" {
		t.Fatalf("blocked = %v", line.fields)
	}
	if r.service.blockedState() != "device_unregistered" {
		t.Fatalf("state = %q", r.service.blockedState())
	}
	r.set(FactSpaceActive, StateDone, "")
	r.quiet(2)
	// The device fact registers the phone again, and the gate lifts.
	r.api.mu.Lock()
	r.api.unregisteredDevice = false
	r.api.mu.Unlock()
	r.service.unblock()
	r.outcome("sync.unblocked")
	r.outcome("sync.summary_sent")
	facts := summaryFacts(r.api.summaries()[1])
	if facts["push_registered"]["state"] != "done" || facts["space_active"]["state"] != "done" {
		t.Fatalf("the summary sent after the registration = %v", facts)
	}
	r.quiet(3)
}

// A fact that crosses its budget changes `stuck` with no event of its own, and
// the summary says so when it does, not before.
func TestAFactPastItsBudgetIsSentAsStuck(t *testing.T) {
	r := newSummaryRig(t)
	r.firstSummary()
	r.advance(summaryInterval)
	r.set(FactPushRegistered, StateWorking, "registering")
	r.outcome("sync.summary_sent")
	working := summaryFacts(r.api.summaries()[1])["push_registered"]
	if working["stuck"] != false || working["budgetMs"] != float64(setupBudgetPush.Milliseconds()) {
		t.Fatalf("the working fact = %v", working)
	}
	crossing := r.clock.Now().Add(setupBudgetPush + time.Millisecond)
	awaitTimer(t, r.clock, crossing)
	r.advance(setupBudgetPush)
	if got := r.requests(); got != 2 {
		t.Fatalf("%d requests with the fact at its budget, want 2", got)
	}
	r.advance(time.Millisecond)
	r.outcome("sync.summary_sent")
	r.quiet(3)
	got := summaryFacts(r.api.summaries()[2])["push_registered"]
	if got["stuck"] != true || got["state"] != "working" {
		t.Fatalf("the fact past its budget = %v", got)
	}
}

// The running service, reconciler and all: its first summary is the checklist
// with the device registered, sent once the device fact is done.
func TestTheServiceSendsItsChecklistOnceTheDeviceIsRegistered(t *testing.T) {
	db, store := openTestStore(t)
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	cfg := summaryConfig(db, api, clock)
	events := captureLog(&cfg)
	startTestService(t, cfg, store)
	awaitLine(t, events, "sync.summary_sent")
	facts := summaryFacts(api.summaries()[0])
	if len(facts) != len(factOrder) || facts["device_registered"]["state"] != "done" || facts["signed_in"]["state"] != "done" ||
		facts["chat_app_linked"]["code"] != "link_chat_app" {
		t.Fatalf("first summary = %v", facts)
	}
}

// The device registration fails twice, and the first summary waits for the
// registration the service's backoff retries, with the clock moved on as its
// timers register.
func TestTheServiceSendsNoSummaryUntilTheDeviceIsRegistered(t *testing.T) {
	db, store := openTestStore(t)
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	api.mu.Lock()
	api.device.failures = 2
	api.mu.Unlock()
	cfg := summaryConfig(db, api, clock)
	events := captureLog(&cfg)
	_, hints := startTestService(t, cfg, store)
	awaitFact(t, hints, db, clock, FactDeviceRegistered, StateFailing, codeRequestFailed)
	if got := api.summaryRequests(); got != 0 {
		t.Fatalf("%d summary requests before the device was registered", got)
	}
	// Each timer the service sets for the registration's backoff is a minute away at most.
	deadline := time.After(hangGuard)
	for sent := false; !sent; {
		select {
		case line := <-events:
			sent = line.event == "sync.summary_sent"
		case <-clock.added:
			clock.Advance(time.Minute)
		case <-deadline:
			t.Fatal("no summary after the device registered")
		}
	}
	if got := summaryFacts(api.summaries()[0])["device_registered"]["state"]; got != "done" {
		t.Fatalf("the first summary has device_registered %v", got)
	}
}

// The API says the phone is not registered while the service runs: the device
// fact registers it again, and the summary follows that registration.
func TestARunningServiceSendsTheSummaryAfterItRegistersTheDeviceAgain(t *testing.T) {
	db, store := openTestStore(t)
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	cfg := summaryConfig(db, api, clock)
	events := captureLog(&cfg)
	service, _ := startTestService(t, cfg, store)
	awaitLine(t, events, "sync.summary_sent")
	mark := len(requestsOf(api))
	api.mu.Lock()
	api.unregisteredDevice = true
	api.mu.Unlock()
	// The interval has passed, so a summary the first passes owed goes now, and a change makes one due.
	clock.Advance(summaryInterval)
	report(t, service, FactPushRegistered, StateDone, "")
	awaitLine(t, events, "sync.blocked")
	awaitLine(t, events, "sync.unblocked")
	awaitLine(t, events, "sync.summary_sent")
	var order []string
	for _, request := range requestsOf(api)[mark:] {
		if strings.Contains(request, "setup") || strings.HasSuffix(request, "/v2/devices") {
			order = append(order, request)
		}
	}
	const put, post = "PUT /v2/devices/self/setup", "POST /v2/devices"
	if len(order) != 3 || order[0] != put || order[1] != post || order[2] != put {
		t.Fatalf("the requests were %v, want the refused summary, the registration, then the summary", order)
	}
}

// Nothing is sent when the limits ask for none.
func TestNoSummaryIsSentWithoutAnInterval(t *testing.T) {
	db, store := openTestStore(t)
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	awaitFact(t, hints, db, clock, FactSyncRunning, StateDone, "")
	if service.summary != nil || api.summaryRequests() != 0 {
		t.Fatalf("a sender with no interval: %v, %d requests", service.summary, api.summaryRequests())
	}
}

// awaitLine waits for the service's next line named event.
func awaitLine(t *testing.T, events chan loggedLine, event string) loggedLine {
	t.Helper()
	deadline := time.After(hangGuard)
	for {
		select {
		case line := <-events:
			if line.event == event {
				return line
			}
		case <-deadline:
			t.Fatalf("no %s line", event)
		}
	}
}

func report(t *testing.T, service *Service, fact FactID, state FactState, code string) {
	t.Helper()
	if err := service.ReportFact(context.Background(), Report{Fact: fact, State: state, Code: code}); err != nil {
		t.Fatal(err)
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
