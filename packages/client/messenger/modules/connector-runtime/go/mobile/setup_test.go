package mobile

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"

	"telephone.computer/connector-runtime/localmatrix"
)

// setupSink records the setup events the native module would emit.
type setupSink struct {
	mu     sync.Mutex
	events []string
}

func (sink *setupSink) OnLocalChange(network, connectionID, generation string) {}

func (sink *setupSink) OnNativeEvent(name, payload string) {
	if name != "onSetupStatusChange" {
		return
	}
	sink.mu.Lock()
	sink.events = append(sink.events, payload)
	sink.mu.Unlock()
}

func (sink *setupSink) heard(fact string) bool {
	sink.mu.Lock()
	defer sink.mu.Unlock()
	for _, event := range sink.events {
		if strings.Contains(event, `"facts":["`+fact+`"]`) {
			return true
		}
	}
	return false
}

// setupAPI is the API's device, chat and Remember routes, recording the
// device requests.
type setupAPI struct {
	server *httptest.Server
	mu     sync.Mutex
	device []map[string]any
	// deviceFailures is how many device registrations still answer 503.
	deviceFailures int
}

func startSetupAPI(t *testing.T) *setupAPI {
	t.Helper()
	api := &setupAPI{}
	api.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/v2/devices":
			api.mu.Lock()
			api.device = append(api.device, body)
			failing := api.deviceFailures > 0
			if failing {
				api.deviceFailures--
			}
			api.mu.Unlock()
			if failing {
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			_, _ = w.Write([]byte(`{"kind":"registered","deviceId":"device-1"}`))
		case r.Method == http.MethodPut && r.URL.Path == "/v2/chats":
			items := []map[string]any{}
			for _, raw := range body["chats"].([]any) {
				chat := raw.(map[string]any)
				items = append(items, map[string]any{"chatKey": localmatrix.ChatKey(chat["network"].(string),
					chat["accountId"].(string), chat["conversationId"].(string))})
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"kind": "registered", "items": items})
		case r.Method == http.MethodGet && r.URL.Path == "/v2/memories/remember":
			_, _ = w.Write([]byte(`{"kind":"requests","items":[]}`))
		default:
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"kind":"not_found"}`))
		}
	}))
	t.Cleanup(api.server.Close)
	return api
}

func (api *setupAPI) deviceRequests() []map[string]any {
	api.mu.Lock()
	defer api.mu.Unlock()
	return append([]map[string]any(nil), api.device...)
}

func syncConfigFor(t *testing.T, origin string) string {
	t.Helper()
	encoded, err := json.Marshal(map[string]string{"origin": origin, "appVersion": "1.2.3", "timezone": "Asia/Kuala_Lumpur",
		"session": `{"session":{"value":"token","expiresAt":null}}`, "installation": "installation-xyz", "model": " Pixel 8 "})
	if err != nil {
		t.Fatal(err)
	}
	return string(encoded)
}

func readSetup(t *testing.T, runtime *Runtime) map[string]setupFact {
	t.Helper()
	status := callNative[setupStatus](t, runtime, "readSetupStatus", nativeRequest(t, runtime, map[string]any{}))
	facts := map[string]setupFact{}
	order := []string{"signed_in", "device_registered", "push_registered", "chat_app_linked", "history_received",
		"space_active", "chats_registered", "sync_running", "first_suggestion_ready"}
	if len(status.Facts) != len(order) {
		t.Fatalf("%d facts read, want %d", len(status.Facts), len(order))
	}
	for index, fact := range status.Facts {
		if fact.Fact != order[index] {
			t.Fatalf("fact %d is %s, want %s", index, fact.Fact, order[index])
		}
		facts[fact.Fact] = fact
	}
	return facts
}

func codeOf(fact setupFact) string {
	if fact.Code == nil {
		return ""
	}
	return *fact.Code
}

func awaitSetup(t *testing.T, runtime *Runtime, fact, state, code string) setupFact {
	t.Helper()
	return eventually(t, fact+" "+state+" "+code, func() (setupFact, bool) {
		found := readSetup(t, runtime)[fact]
		return found, found.State == state && codeOf(found) == code
	})
}

// The app reads and reports the checklist through the generated bridge. A
// connection with no running service reads sync running as not started, and
// the app's report is kept for the next start and announced as a hint.
func TestTheSetupChecklistIsReadAndReportedThroughTheGeneratedBridge(t *testing.T) {
	path := filepath.Join(t.TempDir(), "instagram.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, err := Open("instagram", path)
	if err != nil {
		t.Fatal(err)
	}
	defer runtime.Close()
	sink := &setupSink{}
	runtime.SetLocalChangeSink(sink)
	facts := readSetup(t, runtime)
	if sync := facts["sync_running"]; sync.State != "working" || codeOf(sync) != "not_started" || sync.BudgetMs != 30_000 {
		t.Fatalf("sync running before the service starts = %+v", sync)
	}
	if push := facts["push_registered"]; push.State != "working" || codeOf(push) != "not_reported" || push.BudgetMs != 0 {
		t.Fatalf("push registered before the app reports = %+v", push)
	}
	report := nativeRequest(t, runtime, map[string]any{"fact": "push_registered", "state": "failing",
		"code": "relay_unreachable", "counts": []any{}})
	answer := callNative[setupStatus](t, runtime, "reportSetupFact", report)
	if got := answer.Facts[2]; got.Fact != "push_registered" || got.State != "failing" || codeOf(got) != "relay_unreachable" {
		t.Fatalf("report answered %+v", got)
	}
	eventually(t, "the push hint", func() (bool, bool) { return true, sink.heard("push_registered") })
	// A fact the service owns is not the app's to report; a stale handle is refused.
	for _, request := range []string{
		nativeRequest(t, runtime, map[string]any{"fact": "device_registered", "state": "done", "counts": []any{}}),
		strings.Replace(report, runtime.generation, "other", 1),
	} {
		if _, err := runtime.Call("reportSetupFact", request); err == nil {
			t.Fatalf("%s was accepted", request)
		}
	}
	if _, err := runtime.Call("readSetupStatus", strings.Replace(nativeRequest(t, runtime, map[string]any{}), runtime.generation, "other", 1)); err == nil {
		t.Fatal("a read for another connector generation was accepted")
	}
}

// A service started on a connection with no linked account registers the
// phone right away, with the installation id and the model native code gave
// it, asks for the chat app to be linked, and asks the queue for nothing.
func TestAServiceOnAConnectionWithNoLinkedAccountRegistersThePhone(t *testing.T) {
	path := filepath.Join(t.TempDir(), "instagram.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, err := Open("instagram", path)
	if err != nil {
		t.Fatal(err)
	}
	defer runtime.Close()
	sink := &setupSink{}
	runtime.SetLocalChangeSink(sink)
	api := startSetupAPI(t)
	config := syncConfigFor(t, api.server.URL)
	if err := runtime.StartSync(config); err != nil {
		t.Fatal(err)
	}
	awaitSetup(t, runtime, "device_registered", "done", "")
	awaitSetup(t, runtime, "chat_app_linked", "needs_user", "link_chat_app")
	awaitSetup(t, runtime, "sync_running", "done", "")
	facts := readSetup(t, runtime)
	if facts["signed_in"].State != "done" || facts["chats_registered"].State != "done" ||
		facts["history_received"].State != "working" || codeOf(facts["history_received"]) != "not_linked" {
		t.Fatalf("facts = %+v", facts)
	}
	requests := api.deviceRequests()
	if len(requests) != 1 || requests[0]["installationId"] != "installation-xyz" || requests[0]["model"] != "Pixel 8" {
		t.Fatalf("device requests = %v", requests)
	}
	for _, fact := range []string{"device_registered", "chat_app_linked", "sync_running"} {
		eventually(t, "the "+fact+" hint", func() (bool, bool) { return true, sink.heard(fact) })
	}
	// The app starts the service again at a link: nothing is asked of the API, and the service stays up.
	if err := runtime.StartSync(config); err != nil {
		t.Fatal(err)
	}
	// The app's report reaches a running service, which tells the app.
	report := nativeRequest(t, runtime, map[string]any{"fact": "space_active", "state": "working", "code": "provisioning", "counts": []any{}})
	callNative[setupStatus](t, runtime, "reportSetupFact", report)
	eventually(t, "the Space hint", func() (bool, bool) { return true, sink.heard("space_active") })
	time.Sleep(50 * time.Millisecond)
	if got := len(api.deviceRequests()); got != 1 {
		t.Fatalf("a registered phone was registered %d times", got)
	}
	runtime.StopSync()
	if sync := readSetup(t, runtime)["sync_running"]; sync.State != "working" || codeOf(sync) != "not_started" {
		t.Fatalf("sync running after the service stopped = %+v", sync)
	}
}

// The history fact follows WhatsApp's own tables: nothing from the phone yet,
// then conversations received, then the chats created with their messages.
func TestTheHistoryFactFollowsTheConnectorsHistorySyncTables(t *testing.T) {
	server := startFakeWhatsApp(t)
	runtime := openWhatsAppSourceRuntime(t)
	runtime.whatsAppSource.Config.HistorySync.DispatchWait = 50 * time.Millisecond
	accountID := "60123456871"
	client := connectFakeWhatsApp(t, server, runtime, accountID)
	api := startSetupAPI(t)
	if err := runtime.StartSync(syncConfigFor(t, api.server.URL)); err != nil {
		t.Fatal(err)
	}
	awaitSetup(t, runtime, "chat_app_linked", "done", "")
	first := awaitSetup(t, runtime, "history_received", "working", "waiting_for_phone")
	if first.BudgetMs != 180_000 || len(first.Counts) != 3 || first.Counts[0].Name != "conversations" {
		t.Fatalf("history before the phone sent anything = %+v", first)
	}
	self := types.NewJID(accountID+"99", types.HiddenUserServer)
	alice := types.NewJID("201000000071", types.HiddenUserServer)
	bob := types.NewJID("201000000072", types.HiddenUserServer)
	base := time.Now().Add(-48 * time.Hour).Truncate(time.Second)
	conversation := func(chat types.JID, messages ...*waHistorySync.HistorySyncMsg) *waHistorySync.Conversation {
		return &waHistorySync.Conversation{ID: proto.String(chat.String()), Messages: messages,
			LastMsgTimestamp: proto.Uint64(uint64(base.Add(time.Hour).Unix()))}
	}
	client.Client.DangerousInternals().DispatchEvent(inlineHistorySync(t, self, []*waHistorySync.Conversation{
		conversation(alice,
			historyMessage(alice, "H-A-2", "sounds good", true, base.Add(2*time.Minute)),
			historyMessage(alice, "H-A-1", "dinner tonight?", false, base.Add(time.Minute))),
		conversation(bob, historyMessage(bob, "H-B-1", "the invoice is attached", false, base.Add(time.Hour))),
	}))
	done := awaitSetup(t, runtime, "history_received", "done", "")
	got := map[string]int64{}
	for _, count := range done.Counts {
		got[count.Name] = count.Value
	}
	if got["conversations"] != 2 || got["chats"] != 2 || got["messages"] != 3 || done.BudgetMs != 0 || done.Stuck {
		t.Fatalf("history done = %+v", done)
	}
	source, err := runtime.syncSourceHistory(context.Background())
	if err != nil || source.Queued != 0 || source.Received != 2 || source.Unbridged != 0 {
		t.Fatalf("connector history tables = %+v, %v", source, err)
	}
	// The chats are registered with the API as a fact of their own.
	registered := awaitSetup(t, runtime, "chats_registered", "done", "")
	if len(registered.Counts) != 2 || registered.Counts[0].Value != 2 || registered.Counts[1].Value != 0 {
		t.Fatalf("chats registered = %+v", registered)
	}
}
