//go:build integration

package sync

import (
	"context"
	"net/http"
	"path/filepath"
	"testing"
	"time"
)

// Run with: go test -tags 'sqlite_fts5 integration' -run TestASecondDevice -v ./sync/

// inProcessDevice is a device's sync service on its own database, with its
// status hints and a signal for each lock release the API answered.
type inProcessDevice struct {
	service  *Service
	hints    chan struct{}
	released chan struct{}
}

func startInProcess(t *testing.T, path string, owner *session) *inProcessDevice {
	t.Helper()
	device := &inProcessDevice{hints: make(chan struct{}, 1), released: make(chan struct{}, 1)}
	cfg := deviceConfig(openDevice(t, path), owner.api.origin, owner.cookie, func(event string, _ Fields) {
		if event == "sync.lock_released" {
			signal(device.released)
		}
	})
	cfg.OnStatus = func() { signal(device.hints) }
	service, err := Start(cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(service.Stop)
	device.service = service
	return device
}

// awaitIdle waits until the service finished its items and the API took its
// lock back, so another device may take the chat at once.
func (device *inProcessDevice) awaitIdle(t *testing.T, synced int64) {
	t.Helper()
	awaitStatusWithin(t, device.hints, 5*time.Minute, func() bool {
		status, _ := device.service.Status(context.Background())
		return status.Synced == synced && status.Queued == 0 && status.LocksHeld == 0
	})
	select {
	case <-device.released:
	case <-time.After(time.Minute):
		t.Fatal("the lock release did not reach the API")
	}
}

// historyRuns lists the chat's runs, newest first.
func historyRuns(t *testing.T, owner *session) []map[string]any {
	t.Helper()
	history := owner.must(http.MethodGet, "/v2/chats/"+testChat.Key()+"/history", nil, "history")
	raw, _ := history["runs"].([]any)
	runs := make([]map[string]any, len(raw))
	for index, run := range raw {
		runs[index] = run.(map[string]any)
	}
	return runs
}

func TestASecondDeviceTakingTheLockSkipsTheMessagesTheFirstUploaded(t *testing.T) {
	llm := startFakeLLM(t)
	api := startAPI(t, llm)
	a, b := paidOwner(t, api)
	pathA, pathB := filepath.Join(t.TempDir(), "device-a.db"), filepath.Join(t.TempDir(), "device-b.db")
	history := time.Date(2026, 8, 1, 8, 0, 0, 0, time.UTC)
	seedChat(t, pathA, "history", history, 5000, 100)
	// Device B observed 30 newer messages first and the same history after, so
	// its sequences and observed times, and so its windows' digests, differ.
	seedChat(t, pathB, "later", time.Date(2026, 9, 25, 8, 0, 0, 0, time.UTC), 30, 100)
	seedChat(t, pathB, "history", history, 5000, 100)

	started := time.Now()
	deviceA := startInProcess(t, pathA, a)
	deviceA.awaitIdle(t, 1)
	uploadedA := time.Since(started)
	deviceA.service.Stop()
	extractionsA := llm.count("window_memories_v1")

	started = time.Now()
	deviceB := startInProcess(t, pathB, b)
	deviceB.awaitIdle(t, 1)
	skippedB := time.Since(started)

	// B's run holds only its 30 new messages: one window, one extraction call.
	if extractions := llm.count("window_memories_v1") - extractionsA; extractions != 1 {
		t.Fatalf("device B made %d extraction calls, want 1 for its own window", extractions)
	}
	runs := historyRuns(t, a)
	if len(runs) != 2 {
		t.Fatalf("history runs = %v", runs)
	}
	runB, runA := runs[0], runs[1]
	coverageB := runB["coverage"].(map[string]any)
	if runB["state"] != "done" || runB["windowsTotal"] != float64(1) || runB["windowsCommitted"] != float64(1) ||
		coverageB["discovered"] != float64(5030) || coverageB["fetched"] != float64(5030) ||
		coverageB["processed"] != float64(5030) || coverageB["unavailable"] != float64(0) {
		t.Fatalf("device B's history run = %v", runB)
	}
	if runA["windowsCommitted"] != float64(50) || runA["coverage"].(map[string]any)["processed"] != float64(5000) {
		t.Fatalf("device A's history run = %v", runA)
	}
	if receipts, distinct := countReceipts(t, api, a.userID); receipts != 51 || distinct != 51 {
		t.Fatalf("processing receipts = %d (%d distinct), want A's 50 windows and B's 1", receipts, distinct)
	}
	t.Logf("device A uploaded 5,000 messages (50 windows, %d extraction calls) in %v; device B skipped them and "+
		"uploaded its 30 new ones in %v", extractionsA, uploadedA, skippedB)
}
