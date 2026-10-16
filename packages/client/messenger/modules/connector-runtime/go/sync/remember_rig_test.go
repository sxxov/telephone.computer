package sync

import (
	"context"
	"database/sql"
	"fmt"
	stdsync "sync"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

// rememberRig is a service on a funded chat with an API that lists
// Remember this requests.
type rememberRig struct {
	t       *testing.T
	db      *sql.DB
	store   *localmatrix.Store
	clock   *fakeClock
	api     *fakeAPI
	service *Service
	hints   chan struct{}
}

type rememberOptions struct {
	// saved is how many messages m0... testChat holds; text is each one's text.
	saved int
	text  func(index int) string
	// prepare adds more local data before the service starts.
	prepare func(t *testing.T, store *localmatrix.Store)
	// setup shapes the API before the service starts.
	setup func(api *fakeAPI)
	// config shapes the service's configuration.
	config func(cfg *Config)
}

func startRemember(t *testing.T, saved int) *rememberRig {
	t.Helper()
	return startRememberWith(t, rememberOptions{saved: saved})
}

func startRememberWith(t *testing.T, options rememberOptions) *rememberRig {
	t.Helper()
	db, store := openTestStore(t)
	sent := time.Now().Add(-time.Hour).UTC()
	for index := range options.saved {
		text := fmt.Sprintf("text %d", index)
		if options.text != nil {
			text = options.text(index)
		}
		saveMessage(t, store, fmt.Sprintf("m%d", index), sent.Add(time.Duration(index)*time.Second), text)
	}
	if options.prepare != nil {
		options.prepare(t, store)
	}
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	if options.setup != nil {
		options.setup(api)
	}
	cfg := testConfig(db, api, clock)
	cfg.Limits.SuggestContext = 8
	if options.config != nil {
		options.config(&cfg)
	}
	service, hints := startTestService(t, cfg, store)
	return &rememberRig{t: t, db: db, store: store, clock: clock, api: api, service: service, hints: hints}
}

// awaitDone waits until n queue items are done and the service holds no lock.
func (r *rememberRig) awaitDone(n int) {
	r.t.Helper()
	awaitStatus(r.t, r.hints, func() bool { return itemsIn(r.t, r.db, "done") == n && r.service.locks.count() == 0 })
}

// item is the state and attempts of the queue row with key.
func (r *rememberRig) item(key string) (string, int) {
	r.t.Helper()
	state, attempts, err := r.row(key)
	if err != nil {
		r.t.Fatalf("queue row %s: %v", key, err)
	}
	return state, attempts
}

// row reads the state and attempts of the queue row with key; err is
// sql.ErrNoRows while the row is not queued.
func (r *rememberRig) row(key string) (state string, attempts int, err error) {
	err = r.db.QueryRow(`SELECT state, attempts FROM sync_queue WHERE idempotency_key = ?`, key).Scan(&state, &attempts)
	return state, attempts, err
}

// listed counts the list requests the API has answered.
func (r *rememberRig) listed() int {
	return r.api.count("GET /v2/memories/remember")
}

// afterFetches waits until the API answered n list requests and the service
// finished reading the last one.
func (r *rememberRig) afterFetches(n int) {
	r.t.Helper()
	waitUntil(r.t, func() bool { return r.listed() >= n })
	if idle, err := r.service.Drain(context.Background(), r.clock.Now().Add(time.Minute)); err != nil || !idle {
		r.t.Fatalf("drain after the list: idle %v, %v", idle, err)
	}
}

// awaitHeld waits for n workers of gated jobs to be held and returns their kinds.
func awaitHeld(t *testing.T, api *fakeAPI, n int) []string {
	t.Helper()
	kinds := []string{}
	for len(kinds) < n {
		select {
		case kind := <-api.remember.heldJobs:
			kinds = append(kinds, kind)
		case <-time.After(15 * time.Second):
			t.Fatalf("%d of %d workers held: %v", len(kinds), n, kinds)
		}
	}
	return kinds
}

// textsOf lists the texts a remember job's window streamed.
func textsOf(texts ...string) []string {
	out := make([]string, len(texts))
	for index, text := range texts {
		out[index] = "message:" + text
	}
	return out
}

// logRecorder keeps what the service logged, for tests to read.
type logRecorder struct {
	mu    stdsync.Mutex
	lines []loggedLine
}

func (l *logRecorder) log(event string, fields Fields) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.lines = append(l.lines, loggedLine{event, fields})
}

func (l *logRecorder) snapshot() []loggedLine {
	l.mu.Lock()
	defer l.mu.Unlock()
	return append([]loggedLine(nil), l.lines...)
}

// closeOnce closes a gate unless the test already did.
func closeOnce(gate chan struct{}) {
	select {
	case <-gate:
	default:
		close(gate)
	}
}
