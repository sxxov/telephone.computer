package sync

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

// Import coverage (M10): the counts of the history runs in the durable
// queue, which read the same with the service running or stopped.

func insertRun(t *testing.T, db *sql.DB, key, state string, run historyPayload) {
	t.Helper()
	encoded, err := json.Marshal(run)
	if err != nil {
		t.Fatal(err)
	}
	chatKey := strings.Repeat("c", 63) + key
	_, err = db.Exec(`INSERT INTO sync_queue (kind, chat_key, idempotency_key, state, attempts, next_attempt_at, payload)
		VALUES ('history_run', ?, ?, ?, 0, 0, ?)`, chatKey, "history:"+key, state, string(encoded))
	if err != nil {
		t.Fatal(err)
	}
}

func windowsOf(counts ...int64) []descriptor {
	windows := make([]descriptor, len(counts))
	for index, count := range counts {
		windows[index] = descriptor{FromSeq: int64(index)*1000 + 1, ThroughSeq: int64(index)*1000 + count, MessageCount: count}
	}
	return windows
}

func TestCoverageIsZeroWithoutAnyHistoryRun(t *testing.T) {
	db, _ := openTestStore(t)
	coverage, err := ReadCoverage(context.Background(), db)
	if err != nil || coverage != (Coverage{}) {
		t.Fatalf("coverage = %+v, %v", coverage, err)
	}
}

func TestCoverageSumsTheRunsAndCountsTheWindowsOfARunThatGaveUpAsFailed(t *testing.T) {
	db, _ := openTestStore(t)
	// A run still going: its first job (100 messages) finished, the rest is to do.
	insertRun(t, db, "1", "queued", historyPayload{
		Windows: windowsOf(100, 100, 50), Discovered: 250, Fetched: 250, Processed: 100, Done: []string{"job-1"}})
	// A finished run with 30 messages another device held, one window failed, one unavailable.
	insertRun(t, db, "2", "done", historyPayload{
		Windows: windowsOf(40, 20, 10), Discovered: 100, Fetched: 100, Committed: 30,
		Processed: 40, Failed: 20, Unavailable: 10, Done: []string{"job-2", "job-3"}})
	// A run that ran out of attempts after its first 100 messages: the other 150 are failed.
	insertRun(t, db, "3", "failed", historyPayload{
		Windows: windowsOf(100, 100, 50), Discovered: 250, Fetched: 250, Processed: 100, Done: []string{"job-4"}})
	// Other kinds of work are not history.
	if _, err := db.Exec(`INSERT INTO sync_queue (kind, chat_key, idempotency_key, state, attempts, next_attempt_at, payload)
		VALUES ('window', ?, 'window:x', 'done', 0, 0, '{}')`, strings.Repeat("d", 64)); err != nil {
		t.Fatal(err)
	}
	coverage, err := ReadCoverage(context.Background(), db)
	want := Coverage{Discovered: 600, Fetched: 600, Processed: 100 + 30 + 40 + 100, Failed: 20 + 150, Unavailable: 10}
	if err != nil || coverage != want {
		t.Fatalf("coverage = %+v, %v; want %+v", coverage, err, want)
	}
}

func TestAJobCountsItsMessagesByHowItEnded(t *testing.T) {
	run := historyPayload{Windows: windowsOf(100, 100, 50, 25)}
	run.settle(historyJob{FromWindow: 0, ThroughWindow: 1}, false, 0)
	run.settle(historyJob{FromWindow: 2, ThroughWindow: 2}, true, 20)
	// A job that names windows past the plan counts only the planned ones, and
	// more unavailable messages than it has are clamped.
	run.settle(historyJob{FromWindow: 3, ThroughWindow: 9}, false, 1_000)
	if run.Processed != 200 || run.Failed != 30 || run.Unavailable != 45 {
		t.Fatalf("processed %d, failed %d, unavailable %d", run.Processed, run.Failed, run.Unavailable)
	}
}

func TestAHistoryRunEveryMessageOfWhichAnotherDeviceUploadedCountsProcessed(t *testing.T) {
	db, store := openTestStore(t)
	start := time.Date(2026, 10, 1, 9, 0, 0, 0, time.UTC)
	for index := range 120 {
		if _, err := store.SaveInbound(context.Background(), localmatrix.InboundMessage{Network: testChat.Network,
			AccountID: testChat.AccountID, PortalID: testChat.PortalID, ReceiverID: testChat.AccountID,
			MessageID: fmt.Sprintf("a%d", index), RevisionID: "0", SenderID: "peer",
			SourceTime: start.Add(time.Duration(index) * time.Second), Text: fmt.Sprintf("old %d", index)}); err != nil {
			t.Fatal(err)
		}
	}
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	for index := range 120 {
		api.held[sourceKey{MessageID: fmt.Sprintf("a%d", index), Revision: originalRevision}] = true
	}
	_, hints := startTestService(t, testConfig(db, api, clock), store)
	awaitStatus(t, hints, func() bool { return itemsIn(t, db, "done") == 1 && itemsIn(t, db, "queued") == 0 })
	// The run ended before any window was streamed, and says all 120 are processed.
	coverage, err := ReadCoverage(context.Background(), db)
	if err != nil || coverage != (Coverage{Discovered: 120, Fetched: 120, Processed: 120}) {
		t.Fatalf("coverage = %+v, %v", coverage, err)
	}
}
