//go:build integration

package sync

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	stdsync "sync"
	"testing"
	"time"
)

// The change feed end to end (C120, M7): the real API with local worker
// machines, this package's sync service as phone A, and in place of the app
// the app's own feed reader, appliers, local database and resumeSync hint
// (tests/client/messenger/change-feed-device.ts, run by Bun), with AppState
// and the gomobile bridge replaced by pipes. Run with:
// go test -tags 'sqlite_fts5 integration' -run TestAnAssignment -v ./sync/

// deviceLog counts a service's log events, by event and by event:state or
// event:kind.
type deviceLog struct {
	mu     stdsync.Mutex
	counts map[string]int
	seen   chan struct{}
}

func newDeviceLog() *deviceLog {
	return &deviceLog{counts: map[string]int{}, seen: make(chan struct{}, 1)}
}

func (l *deviceLog) log(event string, fields Fields) {
	l.mu.Lock()
	l.counts[event]++
	for _, name := range []string{"state", "kind"} {
		if value, ok := fields[name].(string); ok {
			l.counts[event+":"+value]++
		}
	}
	l.mu.Unlock()
	signal(l.seen)
}

func (l *deviceLog) count(key string) int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.counts[key]
}

func (l *deviceLog) await(t *testing.T, limit time.Duration, key string, atLeast int) {
	t.Helper()
	deadline := time.After(limit)
	for l.count(key) < atLeast {
		select {
		case <-l.seen:
		case <-deadline:
			t.Fatalf("%s seen %d times in %v, want %d", key, l.count(key), limit, atLeast)
		}
	}
}

// feedApp is the app on phone A. Each resumeSync call it makes reaches the
// service, as the generated bridge passes it on.
type feedApp struct {
	stdin io.WriteCloser
	mu    stdsync.Mutex
	lines []map[string]any
	seen  chan struct{}
}

func startFeedApp(t *testing.T, api *apiProcess, cookie string, cfg Config, service *Service) *feedApp {
	bun, err := exec.LookPath("bun")
	if err != nil {
		t.Skip("bun is not on PATH")
	}
	connection := map[string]any{"network": cfg.Network, "connectionId": cfg.ConnectionID, "generation": cfg.Generation}
	config, _ := json.Marshal(map[string]any{"origin": api.origin, "cookie": cookie, "directory": t.TempDir(),
		"connection": connection})
	cmd := exec.Command(bun, "--no-env-file", "tests/client/messenger/change-feed-device.ts")
	cmd.Dir, cmd.Env = api.root, append(os.Environ(), "CHANGE_FEED_DEVICE="+string(config))
	stdin, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	cmd.Stderr = os.Stderr
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	app := &feedApp{stdin: stdin, seen: make(chan struct{}, 1)}
	done := make(chan struct{})
	t.Cleanup(func() { _ = stdin.Close(); _ = cmd.Process.Kill(); <-done; _ = cmd.Wait() })
	go func() {
		defer close(done)
		scanner := bufio.NewScanner(stdout)
		for scanner.Scan() {
			var line map[string]any
			if json.Unmarshal(scanner.Bytes(), &line) != nil {
				continue
			}
			if line["call"] == "resumeSync" {
				request, _ := line["request"].(map[string]any)
				if fmt.Sprint(request) != fmt.Sprint(connection) {
					t.Errorf("resumeSync for %v, want %v", request, connection)
				} else if err := service.Resume(); err != nil {
					t.Errorf("resume: %v", err)
				}
			}
			app.mu.Lock()
			app.lines = append(app.lines, line)
			app.mu.Unlock()
			signal(app.seen)
		}
	}()
	return app
}

// matching returns the app's lines whose key holds value.
func (app *feedApp) matching(key, value string) []map[string]any {
	app.mu.Lock()
	defer app.mu.Unlock()
	found := []map[string]any{}
	for _, line := range app.lines {
		if line[key] == value {
			found = append(found, line)
		}
	}
	return found
}

func (app *feedApp) await(t *testing.T, limit time.Duration, key, value string, atLeast int) []map[string]any {
	t.Helper()
	deadline := time.After(limit)
	for len(app.matching(key, value)) < atLeast {
		select {
		case <-app.seen:
		case <-deadline:
			t.Fatalf("app %s=%s seen %d times in %v, want %d", key, value, len(app.matching(key, value)), limit, atLeast)
		}
	}
	return app.matching(key, value)
}

// appState sends AppState changes, as the platform does.
func (app *feedApp) appState(t *testing.T, states ...string) {
	for _, state := range states {
		if _, err := fmt.Fprintln(app.stdin, state); err != nil {
			t.Fatal(err)
		}
	}
}

func appliedKinds(line map[string]any) []string {
	kinds := []string{}
	items, _ := line["kinds"].([]any)
	for _, kind := range items {
		kinds = append(kinds, fmt.Sprint(kind))
	}
	return kinds
}

func requireRead(t *testing.T, app *feedApp, reads int, kinds []string) {
	t.Helper()
	read := app.await(t, time.Minute, "event", "read", reads)
	applied := app.matching("event", "applied")
	if read[reads-1]["outcome"] != "done" || len(applied) != reads || !slices.Equal(appliedKinds(applied[reads-1]), kinds) {
		t.Fatalf("read %d = %v, applied %v, want %v", reads, read[reads-1], applied, kinds)
	}
}

func TestAnAssignmentOnAnotherDeviceWakesAParkedChatWhenTheAppReturnsToTheForeground(t *testing.T) {
	llm := startFakeLLM(t)
	api := startAPI(t, llm)
	api.signUp("owner@example.test")
	a, b := api.signIn("owner@example.test"), api.signIn("owner@example.test")
	a.must(http.MethodPost, "/v2/devices", map[string]any{"installationId": "installation-a"}, "registered")
	b.must(http.MethodPost, "/v2/devices", map[string]any{"installationId": "installation-b"}, "registered")
	api.exec(`INSERT INTO pilot_grants (id, tenant_id, issued_at, consumed_group_id) VALUES ('grant-a', ?, 1000, NULL)`, a.userID)
	group := a.must(http.MethodPost, "/v2/groups", map[string]any{"operationId": "op-a", "name": "Feed test"}, "created")
	waitForActiveGroup(t, a)
	a.must(http.MethodPut, "/v2/chats", map[string]any{"chats": []any{map[string]any{"network": testChat.Network,
		"accountId": testChat.AccountID, "conversationId": testChat.PortalID}}}, "registered")

	// Phone A holds the chat's messages; no paid group funds the chat yet.
	path := filepath.Join(t.TempDir(), "device-a.db")
	seedChat(t, path, "live", time.Now().Add(-time.Hour), 3, 3)
	events := newDeviceLog()
	cfg := deviceConfig(openDevice(t, path), api.origin, a.cookie, events.log)
	service, err := Start(cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(service.Stop)
	events.await(t, time.Minute, "sync.not_entitled:parked", 1)

	// The app starts. Without a cursor it reads reset, refreshes everything
	// once and hints the service, which asks again and parks the chat again.
	app := startFeedApp(t, api, a.cookie, cfg, service)
	requireRead(t, app, 1, []string{"reset"})
	events.await(t, time.Minute, "sync.not_entitled:parked", 2)

	// The owner's other phone assigns the chat to the paid group. Nothing
	// reaches phone A, whose chat stays parked for the recheck, an hour.
	b.must(http.MethodPut, fmt.Sprintf("/v2/groups/%s/assignments/%s", group["groupId"], testChat.Key()),
		map[string]any{}, "changed")
	if status, _ := service.Status(context.Background()); status.NotEntitled != 1 || status.Synced != 0 ||
		len(app.matching("call", "resumeSync")) != 1 {
		t.Fatalf("before the foreground: status %+v, hints %d", status, len(app.matching("call", "resumeSync")))
	}

	// The app leaves and returns to the foreground: its feed read finds the
	// assignment, and the hint it sends wakes the parked chat.
	foreground := time.Now()
	app.appState(t, "background", "active")
	events.await(t, 2*time.Minute, "sync.item_done", 1)
	synced := time.Since(foreground)
	requireRead(t, app, 2, []string{"group_chats"})
	status, err := service.Status(context.Background())
	if err != nil || status.NotEntitled != 0 || status.Synced < 1 || len(app.matching("call", "resumeSync")) != 2 {
		t.Fatalf("after the foreground: status %+v (%v), hints %d", status, err, len(app.matching("call", "resumeSync")))
	}
	if synced >= notEntitledRecheck {
		t.Fatalf("synced %v after the foreground, not before the %v recheck", synced, notEntitledRecheck)
	}
	t.Logf("the parked chat synced %v after the app returned to the foreground (recheck %v); %d lock requests parked it",
		synced, notEntitledRecheck, events.count("sync.not_entitled:parked"))
}
