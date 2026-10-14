//go:build integration

package sync

import (
	"bufio"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	stdsync "sync"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

// Run with: go test -tags 'sqlite_fts5 integration' -run TestA5000 -v ./sync/
// It needs bun on PATH and the repository's node_modules installed; set
// SYNC_INTEGRATION_LOGS to a directory to keep the API's and devices' logs.

type helperConfig struct {
	Path    string `json:"path"`
	Origin  string `json:"origin"`
	Session string `json:"session"`
}

func openDevice(t *testing.T, path string) *sql.DB {
	db, err := sql.Open("sqlite3", "file:"+path+"?_busy_timeout=10000&_journal_mode=WAL")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	return db
}

func deviceConfig(db *sql.DB, origin, session string, log Logger) Config {
	return Config{Network: testChat.Network, ConnectionID: "c0ffee" + fmt.Sprintf("%042d", 0),
		Generation: fmt.Sprintf("%048d", 1), Origin: origin, AppVersion: "1.2.3", Session: session,
		Location: time.UTC, Writer: db, Readers: db, Limits: Limits{FrameBytes: 1 << 20, FrameEvents: 100,
			ContextCallBytes: 16 << 10, ContextResultBytes: 80 << 10, ContextCallMS: 5000,
			HistoryRunWindows: 4096, ChatRegistration: 100, SourceStatusMessages: 1000}, Log: log}
}

// TestSyncHelperProcess is device A's sync service in a process of its own,
// so the test can kill it with SIGKILL. It runs only when the test starts it.
func TestSyncHelperProcess(t *testing.T) {
	raw := os.Getenv("SYNC_HELPER")
	if raw == "" {
		t.Skip("runs only as the integration test's device process")
	}
	var cfg helperConfig
	if err := json.Unmarshal([]byte(raw), &cfg); err != nil {
		t.Fatal(err)
	}
	db := openDevice(t, cfg.Path)
	if _, err := localmatrix.NewStore(context.Background(), db); err != nil {
		t.Fatal(err)
	}
	var mu stdsync.Mutex
	out := bufio.NewWriter(os.Stdout)
	log := func(event string, fields Fields) {
		line := map[string]any{"event": event}
		for key, value := range fields {
			line[key] = value
		}
		encoded, _ := json.Marshal(line)
		mu.Lock()
		_, _ = out.Write(append(encoded, '\n'))
		_ = out.Flush()
		mu.Unlock()
	}
	if _, err := Start(deviceConfig(db, cfg.Origin, cfg.Session, log)); err != nil {
		t.Fatal(err)
	}
	select {}
}

// deviceProcess is a running helper and the events it logged.
type deviceProcess struct {
	cmd    *exec.Cmd
	mu     stdsync.Mutex
	counts map[string]int
	times  map[string]time.Time
	kinds  map[string]int
	seen   chan struct{}
	// log keeps the device's lines when SYNC_INTEGRATION_LOGS names a directory.
	log io.Writer
}

func startDevice(t *testing.T, cfg helperConfig) *deviceProcess {
	encoded, _ := json.Marshal(cfg)
	device := &deviceProcess{counts: map[string]int{}, times: map[string]time.Time{}, kinds: map[string]int{},
		seen: make(chan struct{}, 1), log: io.Discard}
	if dir := os.Getenv("SYNC_INTEGRATION_LOGS"); dir != "" {
		file, err := os.OpenFile(filepath.Join(dir, "device.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = file.Close() })
		device.log = file
	}
	device.cmd = exec.Command(os.Args[0], "-test.run=^TestSyncHelperProcess$")
	device.cmd.Env = append(os.Environ(), "SYNC_HELPER="+string(encoded))
	stdout, err := device.cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	device.cmd.Stderr = os.Stderr
	if err := device.cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = device.cmd.Process.Kill(); _ = device.cmd.Wait() })
	go func() {
		scanner := bufio.NewScanner(stdout)
		for scanner.Scan() {
			var line map[string]any
			if json.Unmarshal(scanner.Bytes(), &line) != nil {
				continue
			}
			event, _ := line["event"].(string)
			kind, _ := line["kind"].(string)
			_, _ = fmt.Fprintln(device.log, scanner.Text())
			device.mu.Lock()
			device.counts[event]++
			device.kinds[event+":"+kind]++
			device.times[event] = time.Now()
			device.mu.Unlock()
			signal(device.seen)
		}
	}()
	return device
}

// await waits for the device's log until condition holds.
func (device *deviceProcess) await(t *testing.T, limit time.Duration, condition func(counts, kinds map[string]int) bool) {
	t.Helper()
	deadline := time.After(limit)
	for {
		device.mu.Lock()
		met := condition(device.counts, device.kinds)
		device.mu.Unlock()
		if met {
			return
		}
		select {
		case <-device.seen:
		case <-deadline:
			t.Fatalf("device condition not met in %v: %v", limit, device.counts)
		}
	}
}

// seedChat writes count messages of the test chat, perDay to a day.
func seedChat(t *testing.T, path string, prefix string, first time.Time, count, perDay int) {
	db, err := sql.Open("sqlite3", "file:"+path+"?_journal_mode=WAL&_synchronous=OFF")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	store, err := localmatrix.NewStore(context.Background(), db)
	if err != nil {
		t.Fatal(err)
	}
	for index := range count {
		sent := first.Add(time.Duration(index/perDay) * 24 * time.Hour).Add(time.Duration(index%perDay) * time.Minute)
		sender := "peer"
		if index%3 == 0 {
			sender = testChat.AccountID
		}
		if _, err := store.SaveInbound(context.Background(), localmatrix.InboundMessage{
			Network: testChat.Network, AccountID: testChat.AccountID, PortalID: testChat.PortalID,
			ReceiverID: testChat.AccountID, MessageID: fmt.Sprintf("%s-%d", prefix, index), RevisionID: "0",
			SenderID: sender, SourceTime: sent, Text: fmt.Sprintf("synthetic message %d of the history", index),
		}); err != nil {
			t.Fatal(err)
		}
	}
}

func waitForActiveGroup(t *testing.T, owner *session) {
	deadline := time.Now().Add(60 * time.Second)
	for time.Now().Before(deadline) {
		_, listed := owner.call(http.MethodGet, "/v2/groups", nil)
		items, _ := listed["items"].([]any)
		if len(items) == 1 && items[0].(map[string]any)["status"] == "active" {
			return
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatal("the paid group did not become active")
}

func countReceipts(t *testing.T, api *apiProcess, userID string) (int, int) {
	db, err := sql.Open("sqlite3", "file:"+filepath.Join(api.tenants, url.PathEscape(userID)+".db")+"?mode=ro")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var rows, distinct int
	if err := db.QueryRow(`SELECT count(*), count(DISTINCT extraction_key) FROM processing_receipts`).Scan(&rows, &distinct); err != nil {
		t.Fatal(err)
	}
	return rows, distinct
}

// paidOwner signs one user in twice, as two phones, registers both devices,
// and assigns the test chat to a paid group the user owns.
func paidOwner(t *testing.T, api *apiProcess) (*session, *session) {
	api.signUp("owner@example.test")
	a, b := api.signIn("owner@example.test"), api.signIn("owner@example.test")
	a.must(http.MethodPost, "/v2/devices", map[string]any{"installationId": "installation-a"}, "registered")
	b.must(http.MethodPost, "/v2/devices", map[string]any{"installationId": "installation-b"}, "registered")
	api.exec(`INSERT INTO pilot_grants (id, tenant_id, issued_at, consumed_group_id) VALUES ('grant-a', ?, 1000, NULL)`, a.userID)
	group := a.must(http.MethodPost, "/v2/groups", map[string]any{"operationId": "op-a", "name": "Sync test"}, "created")
	waitForActiveGroup(t, a)
	a.must(http.MethodPut, "/v2/chats", map[string]any{"chats": []any{map[string]any{"network": testChat.Network,
		"accountId": testChat.AccountID, "conversationId": testChat.PortalID}}}, "registered")
	a.must(http.MethodPut, fmt.Sprintf("/v2/groups/%s/assignments/%s", group["groupId"], testChat.Key()),
		map[string]any{}, "changed", "existing")
	return a, b
}

// verifyCommittedOnce checks the history run committed each of its 50
// windows once (5,000 messages processed) and the tenant holds one
// processing receipt per window, B's live window included.
func verifyCommittedOnce(t *testing.T, api *apiProcess, a *session) {
	history := a.must(http.MethodGet, "/v2/chats/"+testChat.Key()+"/history", nil, "history")
	runs, _ := history["runs"].([]any)
	if len(runs) != 1 {
		t.Fatalf("history runs = %v", history)
	}
	run := runs[0].(map[string]any)
	coverage := run["coverage"].(map[string]any)
	if run["state"] != "done" || run["windowsTotal"] != float64(50) || run["windowsCommitted"] != float64(50) ||
		coverage["discovered"] != float64(5000) || coverage["processed"] != float64(5000) ||
		coverage["failed"] != float64(0) || coverage["unavailable"] != float64(0) {
		t.Fatalf("history run = %v", run)
	}
	receipts, distinct := countReceipts(t, api, a.userID)
	if receipts != 51 || distinct != 51 {
		t.Fatalf("processing receipts = %d (%d distinct), want 50 history windows and 1 live window", receipts, distinct)
	}
}

func TestA5000MessageChatSyncsOnceAcrossAKillAndASecondDeviceWaitsForTheLock(t *testing.T) {
	began := time.Now()
	llm := startFakeLLM(t)
	api := startAPI(t, llm)
	a, b := paidOwner(t, api)

	pathA, pathB := filepath.Join(t.TempDir(), "device-a.db"), filepath.Join(t.TempDir(), "device-b.db")
	seeded := time.Now()
	seedChat(t, pathA, "history", time.Date(2026, 8, 1, 8, 0, 0, 0, time.UTC), 5000, 100)
	seedChat(t, pathB, "later", time.Date(2026, 9, 25, 8, 0, 0, 0, time.UTC), 30, 100)
	t.Logf("seeded 5,030 local messages in %v; API ready in %v", time.Since(seeded), seeded.Sub(began))

	// Device A plans one history run and streams it; it is killed partway.
	syncStarted := time.Now()
	first := startDevice(t, helperConfig{Path: pathA, Origin: api.origin, Session: a.cookie})
	first.await(t, 3*time.Minute, func(counts, _ map[string]int) bool { return counts["sync.window_streamed"] >= 10 })
	if err := first.cmd.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	_ = first.cmd.Wait()
	killedAt := time.Now()

	// Device B, the same user's other phone, tries the chat while A's lock stands.
	var bMu stdsync.Mutex
	bEvents := map[string]time.Time{}
	dbB := openDevice(t, pathB)
	hints := make(chan struct{}, 1)
	cfgB := deviceConfig(dbB, api.origin, b.cookie, func(event string, _ Fields) {
		bMu.Lock()
		if _, seen := bEvents[event]; !seen {
			bEvents[event] = time.Now()
		}
		bMu.Unlock()
	})
	cfgB.OnStatus = func() { signal(hints) }
	serviceB, err := Start(cfgB)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(serviceB.Stop)
	awaitStatus(t, hints, func() bool {
		status, _ := serviceB.Status(context.Background())
		return status.WaitingForLock == 1
	})

	// A restarts on the same local database and finishes the run.
	second := startDevice(t, helperConfig{Path: pathA, Origin: api.origin, Session: a.cookie})
	second.await(t, 5*time.Minute, func(counts, kinds map[string]int) bool {
		return kinds["sync.item_done:history_run"] == 1 && counts["sync.lock_released"] >= 1
	})
	finishedAt := time.Now()
	second.mu.Lock()
	releasedAt := second.times["sync.lock_released"]
	second.mu.Unlock()

	// B takes the lock only after A gave it back, then syncs its own window.
	// B asks again when the lock it saw expires, so it can wait a lease past A's release.
	awaitStatusWithin(t, hints, 2*time.Minute, func() bool {
		status, _ := serviceB.Status(context.Background())
		return status.Synced == 1 && status.LocksHeld == 0
	})
	bMu.Lock()
	bLocked := bEvents["sync.lock_held"]
	bMu.Unlock()
	if bLocked.IsZero() || bLocked.Before(releasedAt) {
		t.Fatalf("device B held the lock at %v, before A released it at %v", bLocked, releasedAt)
	}

	// Exactly once: the run's 50 windows each committed once, and B's one window.
	verifyCommittedOnce(t, api, a)
	t.Logf("synced 5,000 messages in %v (killed after %v, restart to done %v); device B waited %v for the lock, "+
		"taking it %v after A released it; %d extraction calls for 51 windows",
		finishedAt.Sub(syncStarted), killedAt.Sub(syncStarted), finishedAt.Sub(killedAt), bLocked.Sub(killedAt),
		bLocked.Sub(releasedAt), llm.count("window_memories_v1"))
}
