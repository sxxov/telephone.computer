package sync

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	stdsync "sync"
	"testing"
	"time"

	_ "github.com/mattn/go-sqlite3"

	"telephone.computer/connector-runtime/localmatrix"
)

// fakeClock is a test clock: time moves only when the test advances it.
type fakeClock struct {
	mu      stdsync.Mutex
	now     time.Time
	waiters []fakeWaiter
	added   chan struct{}
}

type fakeWaiter struct {
	at time.Time
	ch chan time.Time
}

func newFakeClock(now time.Time) *fakeClock {
	return &fakeClock{now: now, added: make(chan struct{}, 64)}
}

func (c *fakeClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *fakeClock) After(d time.Duration) <-chan time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	ch := make(chan time.Time, 1)
	if d <= 0 {
		ch <- c.now
		return ch
	}
	c.waiters = append(c.waiters, fakeWaiter{at: c.now.Add(d), ch: ch})
	select {
	case c.added <- struct{}{}:
	default:
	}
	return ch
}

// waiting reports whether anything waits on the clock.
func (c *fakeClock) waiting() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return len(c.waiters) > 0
}

// hasWaiter reports whether something waits for exactly at.
func (c *fakeClock) hasWaiter(at time.Time) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, waiter := range c.waiters {
		if waiter.at.Equal(at) {
			return true
		}
	}
	return false
}

// Advance moves time on and fires every waiter now due.
func (c *fakeClock) Advance(d time.Duration) {
	c.mu.Lock()
	c.now = c.now.Add(d)
	kept := c.waiters[:0]
	for _, waiter := range c.waiters {
		if !waiter.at.After(c.now) {
			waiter.ch <- c.now
		} else {
			kept = append(kept, waiter)
		}
	}
	c.waiters = kept
	c.mu.Unlock()
}

// fakeJob is one job the fake API enqueued and its fake worker's script.
type fakeJob struct {
	kind     string
	chatKey  string
	windows  []descriptor
	finished bool
	// received holds each streamed window's decoded events.
	received [][]map[string]any
	// unavailable counts window_unavailable answers.
	unavailable int
	// target scripts a target job (serve_test.go).
	target *targetScript
}

// fakeAPI implements the API routes the sync service calls and a scripted
// worker behind the job socket, recording what the device sent.
type fakeAPI struct {
	t      *testing.T
	clock  Clock
	mu     stdsync.Mutex
	server *httptest.Server
	// lock state per chat
	lockGeneration map[string]int64
	lockExpires    map[string]time.Time
	lockTTL        time.Duration
	// otherDevice holds the chat's lock until the test frees it.
	otherDevice map[string]bool
	notEntitled map[string]bool
	// quotaExhausted answers the chat's window and history enqueues
	// quota_exhausted (C134) with this Retry-After, until the test lifts it.
	quotaExhausted map[string]time.Duration
	// llmHeld answers the chat's window and history enqueues llm_budget_reached (C141: OpenAI's
	// spend limit holds) with this Retry-After, until the test lifts it.
	llmHeld map[string]time.Duration
	// llmHeldTickets does the same for the stream tickets of the chat's queued jobs.
	llmHeldTickets map[string]time.Duration
	// historyPaused answers the chat's history run starts history_paused (BP-04)
	// with this Retry-After, until the test lifts it; pausedTickets does the same
	// for the stream tickets of the chat's history jobs.
	historyPaused map[string]time.Duration
	pausedTickets map[string]time.Duration
	registered    map[string]bool
	// unregisteredDevice answers chat registration device_registration_required
	// until a phone registers (POST /v2/devices).
	unregisteredDevice bool
	jobs               map[string]*fakeJob
	byDigest           map[string]string
	tickets            map[string]string
	changes            []map[string]any
	requests           []string
	// queuedTickets answers this many ticket requests `queued` first.
	queuedTickets int
	renewKind     string
	// contextQuery, when set, is sent as a context call before done.
	contextQuery json.RawMessage
	contextReply chan json.RawMessage
	// beforeWindow runs before the worker asks for history window index.
	beforeWindow func(index int)
	// held are the revisions the owner's tenant holds (M3b); asked counts
	// the revisions status requests named.
	held  map[sourceKey]bool
	asked int
	// histories holds each history run request's body.
	histories []map[string]any
	// releaseGate, when set, holds every lock release until it is closed;
	// releaseStarted is signalled as each one arrives. A release whose
	// request the device abandons meanwhile is never applied.
	releaseGate    chan struct{}
	releaseStarted chan struct{}
	// staleNotEntitled, when set, holds the next lock request until it is
	// closed, then answers not_entitled whatever the chat's state: an answer
	// decided before a change the test makes meanwhile. lockStarted is
	// signalled as that request arrives.
	staleNotEntitled chan struct{}
	lockStarted      chan struct{}
	// remember is the Remember this side of the fake (fake_remember_test.go).
	remember rememberFake
	// device is the device side of the fake (fake_device_test.go).
	device deviceFake
	// summary is the setup summary side of the fake (fake_summary_test.go).
	summary summaryFake
	// workerErrors are the errors the fake workers ended on, logged at cleanup.
	workerErrors []string
	// silentWorker makes every job's worker send nothing on its socket.
	silentWorker bool
	// upgradeRequired answers every request 426 upgrade_required.
	upgradeRequired bool
	// chatFault, when set, says whether the nth chat registration (from 1)
	// loses its connection.
	chatFault func(n int) bool
	chatPuts  int
}

func newFakeAPI(t *testing.T, clock Clock) *fakeAPI {
	api := &fakeAPI{t: t, clock: clock, lockGeneration: map[string]int64{}, lockExpires: map[string]time.Time{},
		lockTTL: 30 * time.Second, otherDevice: map[string]bool{}, notEntitled: map[string]bool{}, quotaExhausted: map[string]time.Duration{}, llmHeld: map[string]time.Duration{}, llmHeldTickets: map[string]time.Duration{},
		historyPaused: map[string]time.Duration{}, pausedTickets: map[string]time.Duration{},
		registered: map[string]bool{}, jobs: map[string]*fakeJob{}, byDigest: map[string]string{},
		tickets: map[string]string{}, contextReply: make(chan json.RawMessage, 1), held: map[sourceKey]bool{}}
	api.server = httptest.NewServer(http.HandlerFunc(api.serve))
	t.Cleanup(api.server.Close)
	// Cleanups run last in first out: this one reports before the server closes.
	t.Cleanup(func() {
		api.mu.Lock()
		errs := append([]string(nil), api.workerErrors...)
		api.mu.Unlock()
		for _, err := range errs {
			t.Logf("fake worker: %s", err)
		}
	})
	return api
}

func (f *fakeAPI) answer(w http.ResponseWriter, status int, body map[string]any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Date", f.clock.Now().UTC().Format(http.TimeFormat))
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func (f *fakeAPI) serve(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get(appVersionHeader) == "" || f.upgradeRequired {
		f.answer(w, 426, map[string]any{"kind": "upgrade_required"})
		return
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) == 4 && parts[1] == "jobs" && parts[3] == "stream" {
		f.stream(w, r, parts[2])
		return
	}
	var body map[string]any
	_ = json.NewDecoder(r.Body).Decode(&body)
	if r.Header.Get("Cookie") != "session=token" {
		f.answer(w, 401, map[string]any{"kind": "unauthenticated"})
		return
	}
	if f.heldRequest(r) {
		return
	}
	if r.Method == http.MethodDelete && len(parts) == 4 && parts[3] == "upload-lock" && f.releaseGate != nil {
		signal(f.releaseStarted)
		select {
		case <-f.releaseGate:
		case <-r.Context().Done():
			return
		}
	}
	if r.Method == http.MethodPost && len(parts) == 4 && parts[3] == "upload-lock" && f.answeredStale(w, r) {
		return
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.requests = append(f.requests, r.Method+" "+r.URL.Path)
	switch {
	case r.Method == http.MethodPost && r.URL.Path == "/v2/devices":
		f.registerDevice(w, body)
	case r.Method == http.MethodPut && r.URL.Path == "/v2/devices/self/setup":
		f.putSummary(w, body)
	case r.Method == http.MethodPut && r.URL.Path == "/v2/chats" && f.chatFaulted():
		dropConnection(w)
	case r.Method == http.MethodPut && r.URL.Path == "/v2/chats" && f.unregisteredDevice:
		f.answer(w, 409, map[string]any{"kind": "device_registration_required"})
	case r.Method == http.MethodPut && r.URL.Path == "/v2/chats":
		f.registerChats(w, body)
	case len(parts) == 4 && parts[1] == "chats" && parts[3] == "upload-lock":
		f.lock(w, r.Method, parts[2], body)
	case r.Method == http.MethodGet && r.URL.Path == "/v2/memories/remember":
		f.rememberList(w)
	case len(parts) == 4 && parts[1] == "chats" && parts[3] == "windows":
		f.enqueueWindow(w, parts[2], body)
	case len(parts) == 4 && parts[1] == "chats" && parts[3] == "history-runs":
		f.historyRun(w, parts[2], body)
	case len(parts) == 4 && parts[1] == "chats" && parts[3] == "source-changes":
		f.sourceChange(w, parts[2], body)
	case len(parts) == 4 && parts[1] == "chats" && parts[3] == "source-status":
		f.sourceStatus(w, parts[2], body)
	case len(parts) == 4 && parts[1] == "jobs" && parts[3] == "stream-ticket":
		f.ticket(w, parts[2])
	default:
		f.answer(w, 404, map[string]any{"kind": "not_found"})
	}
}

// chatFaulted counts a chat registration and says whether it is lost.
func (f *fakeAPI) chatFaulted() bool {
	f.chatPuts++
	return f.chatFault != nil && f.chatFault(f.chatPuts)
}

// answeredStale answers a lock request held by staleNotEntitled.
func (f *fakeAPI) answeredStale(w http.ResponseWriter, r *http.Request) bool {
	f.mu.Lock()
	stale := f.staleNotEntitled
	f.staleNotEntitled = nil
	f.mu.Unlock()
	if stale == nil {
		return false
	}
	signal(f.lockStarted)
	select {
	case <-stale:
	case <-r.Context().Done():
		return true
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.requests = append(f.requests, r.Method+" "+r.URL.Path)
	f.answer(w, 403, map[string]any{"kind": "not_entitled"})
	return true
}

func decodeDescriptor(body map[string]any) descriptor {
	number := func(name string) int64 { value, _ := body[name].(float64); return int64(value) }
	digest, _ := body["digest"].(string)
	return descriptor{FromSeq: number("fromSeq"), ThroughSeq: number("throughSeq"), MessageCount: number("messageCount"), Digest: digest}
}

func (f *fakeAPI) registerChats(w http.ResponseWriter, body map[string]any) {
	chats, _ := body["chats"].([]any)
	items := []map[string]any{}
	for _, raw := range chats {
		chat := raw.(map[string]any)
		key := localmatrix.ChatKey(chat["network"].(string), chat["accountId"].(string), chat["conversationId"].(string))
		f.registered[key] = true
		items = append(items, map[string]any{"chatKey": key})
	}
	f.answer(w, 200, map[string]any{"kind": "registered", "items": items})
}

func (f *fakeAPI) lock(w http.ResponseWriter, method, key string, body map[string]any) {
	now := f.clock.Now()
	generation, _ := body["generation"].(float64)
	held := f.lockGeneration[key] > 0 && f.lockExpires[key].After(now)
	switch {
	case !f.registered[key]:
		f.answer(w, 404, map[string]any{"kind": "unknown_chat"})
	case f.notEntitled[key]:
		f.answer(w, 403, map[string]any{"kind": "not_entitled"})
	case method == http.MethodPost && f.otherDevice[key]:
		f.answer(w, 409, map[string]any{"kind": "chat_upload_locked", "expiresAt": now.Add(5 * time.Second).UnixMilli()})
	case method == http.MethodPost && held:
		f.answer(w, 409, map[string]any{"kind": "chat_upload_locked", "expiresAt": f.lockExpires[key].UnixMilli()})
	case method == http.MethodPost:
		f.lockGeneration[key]++
		f.lockExpires[key] = now.Add(f.lockTTL)
		f.answer(w, 200, map[string]any{"kind": "granted", "generation": f.lockGeneration[key], "expiresAt": f.lockExpires[key].UnixMilli()})
	case !held || int64(generation) != f.lockGeneration[key] || (method == http.MethodPut && f.renewKind == "lost"):
		f.answer(w, 409, map[string]any{"kind": "lost"})
	case method == http.MethodPut:
		f.lockExpires[key] = now.Add(f.lockTTL)
		f.answer(w, 200, map[string]any{"kind": "ok", "expiresAt": f.lockExpires[key].UnixMilli()})
	default:
		f.lockExpires[key] = now
		f.answer(w, 200, map[string]any{"kind": "ok"})
	}
}

func (f *fakeAPI) holds(key string) bool {
	return f.lockGeneration[key] > 0 && f.lockExpires[key].After(f.clock.Now())
}

// refuseQuota answers a funding Space with no messages left: 429, the end of
// its period in the body and as Retry-After.
func (f *fakeAPI) refuseQuota(w http.ResponseWriter, wait time.Duration) {
	w.Header().Set("Retry-After", fmt.Sprint(int(wait.Seconds())))
	f.answer(w, 429, map[string]any{"kind": "quota_exhausted",
		"resetsAt": f.clock.Now().Add(wait).UTC().Format(time.RFC3339)})
}

// refuseLlmHeld answers new paid work while OpenAI's spend limit holds: 503, the end of the hold in the body
// and as Retry-After.
func (f *fakeAPI) refuseLlmHeld(w http.ResponseWriter, wait time.Duration) {
	w.Header().Set("Retry-After", fmt.Sprint(int(wait.Seconds())))
	f.answer(w, 503, map[string]any{"kind": "llm_budget_reached",
		"resetsAt": f.clock.Now().Add(wait).UTC().Format(time.RFC3339)})
}

// refuseHistoryPaused answers a history that is paused: 409, the end of the period as Retry-After.
func (f *fakeAPI) refuseHistoryPaused(w http.ResponseWriter, wait time.Duration) {
	w.Header().Set("Retry-After", fmt.Sprint(int(wait.Seconds())))
	f.answer(w, 409, map[string]any{"kind": "history_paused", "reason": "auto",
		"resetsAt": f.clock.Now().Add(wait).UTC().Format(time.RFC3339)})
}

func (f *fakeAPI) enqueue(w http.ResponseWriter, key, kind string, windows []descriptor, digest string) {
	if !f.holds(key) {
		f.answer(w, 409, map[string]any{"kind": "upload_lock_required"})
		return
	}
	if wait, refused := f.quotaExhausted[key]; refused {
		f.refuseQuota(w, wait)
		return
	}
	if wait, held := f.llmHeld[key]; held {
		f.refuseLlmHeld(w, wait)
		return
	}
	if id, ok := f.byDigest[kind+digest]; ok {
		f.answer(w, 200, map[string]any{"kind": "existing", "jobId": id})
		return
	}
	id := fmt.Sprintf("job-%d", len(f.jobs)+1)
	f.jobs[id] = &fakeJob{kind: kind, chatKey: key, windows: windows}
	f.byDigest[kind+digest] = id
	f.answer(w, 201, map[string]any{"kind": "enqueued", "jobId": id})
}

func (f *fakeAPI) historyRun(w http.ResponseWriter, key string, body map[string]any) {
	f.histories = append(f.histories, body)
	raw, _ := json.Marshal(body["windows"])
	var windows []descriptor
	_ = json.Unmarshal(raw, &windows)
	if !f.holds(key) {
		f.answer(w, 409, map[string]any{"kind": "upload_lock_required"})
		return
	}
	if wait, refused := f.quotaExhausted[key]; refused {
		f.refuseQuota(w, wait)
		return
	}
	if wait, paused := f.historyPaused[key]; paused {
		f.refuseHistoryPaused(w, wait)
		return
	}
	if wait, held := f.llmHeld[key]; held {
		f.refuseLlmHeld(w, wait)
		return
	}
	digest := sha256.Sum256(raw)
	planKey := "history" + hex.EncodeToString(digest[:])
	kind, id := "existing", f.byDigest[planKey]
	if id == "" {
		kind, id = "created", fmt.Sprintf("job-%d", len(f.jobs)+1)
		f.jobs[id] = &fakeJob{kind: "history", chatKey: key, windows: windows}
		f.byDigest[planKey] = id
	}
	f.answer(w, 201, map[string]any{"kind": kind, "runId": "run-" + id,
		"jobs": []map[string]any{{"jobId": id, "fromWindow": 0, "throughWindow": len(windows) - 1}}})
}

// sourceStatus answers which of the named revisions the tenant holds (M3b).
func (f *fakeAPI) sourceStatus(w http.ResponseWriter, key string, body map[string]any) {
	if !f.holds(key) {
		f.answer(w, 409, map[string]any{"kind": "upload_lock_required"})
		return
	}
	messages, _ := body["messages"].([]any)
	committed := make([]bool, len(messages))
	for index, raw := range messages {
		message, _ := raw.(map[string]any)
		committed[index] = f.held[sourceKey{MessageID: fmt.Sprint(message["sourceMessageId"]),
			Revision: fmt.Sprint(message["revision"])}]
	}
	f.asked += len(messages)
	f.answer(w, 200, map[string]any{"kind": "status", "committed": committed})
}

func (f *fakeAPI) sourceChange(w http.ResponseWriter, key string, body map[string]any) {
	f.changes = append(f.changes, body)
	if body["kind"] != "edit" {
		f.answer(w, 201, map[string]any{"kind": "enqueued", "jobId": fmt.Sprintf("delete-%d", len(f.changes))})
		return
	}
	window := decodeDescriptor(body["window"].(map[string]any))
	window.Digest, _ = body["digest"].(string)
	f.enqueue(w, key, "edit", []descriptor{window}, window.Digest)
}

func (f *fakeAPI) ticket(w http.ResponseWriter, id string) {
	job := f.jobs[id]
	switch {
	case job == nil:
		f.answer(w, 404, map[string]any{"kind": "unknown_job"})
	case job.finished:
		f.answer(w, 409, map[string]any{"kind": "job_finished"})
	case job.kind == "history" && f.pausedTickets[job.chatKey] > 0:
		f.refuseHistoryPaused(w, f.pausedTickets[job.chatKey])
	case f.llmHeldTickets[job.chatKey] > 0:
		f.refuseLlmHeld(w, f.llmHeldTickets[job.chatKey])
	case f.queuedTickets > 0:
		f.queuedTickets--
		w.Header().Set("Retry-After", "7")
		f.answer(w, 503, map[string]any{"kind": "queued", "position": 2})
	default:
		ticket := strings.Repeat("t", 40) + fmt.Sprintf("%03d", len(f.tickets))
		f.tickets[ticket] = id
		f.answer(w, 201, map[string]any{"kind": "issued", "ticket": ticket, "expiresAt": f.clock.Now().Add(time.Minute).UnixMilli()})
	}
}

// openTestStore is a local store on a WAL file, read and written through one pool.
func openTestStore(t *testing.T) (*sql.DB, *localmatrix.Store) {
	t.Helper()
	db, err := sql.Open("sqlite3", "file:"+filepath.Join(t.TempDir(), "local.db")+"?_busy_timeout=5000&_journal_mode=WAL")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	store, err := localmatrix.NewStore(context.Background(), db)
	if err != nil {
		t.Fatal(err)
	}
	return db, store
}

func saveMessage(t *testing.T, store *localmatrix.Store, id string, sent time.Time, text string) string {
	t.Helper()
	message := localmatrix.InboundMessage{
		Network: testChat.Network, AccountID: testChat.AccountID, PortalID: testChat.PortalID,
		ReceiverID: testChat.AccountID, MessageID: id, PartID: "", RevisionID: "0", SenderID: "peer",
		SourceTime: sent, Text: text,
	}
	eventID, err := saveRetrying(store, message)
	if err != nil {
		t.Fatal(err)
	}
	return eventID
}

// testInstallation is the installation id the test services register with.
const testInstallation = "installation-1"

var testLimits = Limits{FrameBytes: 1 << 20, FrameEvents: 100, ContextCallBytes: 16 << 10, ContextResultBytes: 80 << 10,
	ContextCallMS: 5000, HistoryRunWindows: 4096, ChatRegistration: 100, SourceStatusMessages: 1000}

func testConfig(db *sql.DB, api *fakeAPI, clock Clock) Config {
	return Config{
		Network: testChat.Network, ConnectionID: strings.Repeat("a", 48), Generation: strings.Repeat("b", 48),
		Origin: api.server.URL, AppVersion: "1.2.3", Session: "session=token", Location: time.UTC,
		Installation: testInstallation, DeviceModel: "Test Phone",
		Writer: db, Readers: db, Limits: testLimits, Clock: clock,
	}
}

// saveRetrying saves a message, again when it meets the service's write: the
// test pool has several connections where the runtime has one writer.
func saveRetrying(store *localmatrix.Store, message localmatrix.InboundMessage) (string, error) {
	for range 50 {
		eventID, err := store.SaveInbound(context.Background(), message)
		if err == nil || !strings.Contains(err.Error(), "locked") {
			return eventID, err
		}
		time.Sleep(10 * time.Millisecond)
	}
	return store.SaveInbound(context.Background(), message)
}
