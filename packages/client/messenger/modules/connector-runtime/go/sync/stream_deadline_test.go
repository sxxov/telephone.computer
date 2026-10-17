package sync

import (
	"strings"
	stdsync "sync"
	"testing"
	"time"
)

// A worker that goes silent ends its stream with the code read_timeout, and
// a stream that ends so twice with nothing from the worker fails the job as
// worker_silent: the item retries with its own backoff, and the next stream,
// with a worker that answers, finishes it.
func TestASilentWorkerEndsItsStreamWithAReasonAndTheItemRetries(t *testing.T) {
	db, store := openTestStore(t)
	saveMessage(t, store, "m0", time.Now().Add(-time.Hour), "hello")
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	api.silentWorker = true
	var mu stdsync.Mutex
	var codes []string
	cfg := testConfig(db, api, clock)
	cfg.StreamReadTimeout = 50 * time.Millisecond
	cfg.Log = func(event string, fields Fields) {
		if event == "sync.stream_ended" || event == "sync.item_retry" {
			mu.Lock()
			codes = append(codes, event+" "+strings.TrimSpace(strings.Join([]string{asString(fields["state"]), asString(fields["code"])}, " ")))
			mu.Unlock()
		}
	}
	_, _ = startTestService(t, cfg, store)
	advanceUntil(t, clock, 2*time.Second, func() bool {
		mu.Lock()
		defer mu.Unlock()
		for _, line := range codes {
			if line == "sync.item_retry worker_silent" {
				return true
			}
		}
		return false
	})
	mu.Lock()
	ended := 0
	for _, line := range codes {
		if line == "sync.stream_ended closed read_timeout" {
			ended++
		}
	}
	mu.Unlock()
	if ended != streamSilentMax {
		t.Fatalf("%d streams ended on read_timeout, want %d: %v", ended, streamSilentMax, codes)
	}
	var attempts int
	if err := db.QueryRow(`SELECT attempts FROM sync_queue`).Scan(&attempts); err != nil || attempts != 1 {
		t.Fatalf("item attempts = %d, %v", attempts, err)
	}
	api.mu.Lock()
	api.silentWorker = false
	api.mu.Unlock()
	advanceUntil(t, clock, 2*time.Second, func() bool { return itemsIn(t, db, "done") == 1 })
}

func asString(value any) string {
	text, _ := value.(string)
	return text
}
