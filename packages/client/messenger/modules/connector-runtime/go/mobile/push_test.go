package mobile

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
	"telephone.computer/connector-runtime/notify"
)

func openPushRuntime(t *testing.T, network string) *Runtime {
	t.Helper()
	path := filepath.Join(t.TempDir(), network+".db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, err := openSource(network, path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = runtime.Close() })
	return runtime
}

func saveIncoming(t *testing.T, runtime *Runtime, id, text string) {
	t.Helper()
	saveIncomingAt(t, runtime, id, text, time.Date(2026, 10, 14, 8, 0, 0, 0, time.UTC))
}

func saveIncomingAt(t *testing.T, runtime *Runtime, id, text string, sentAt time.Time) {
	t.Helper()
	if _, err := runtime.store.SaveInbound(context.Background(), localmatrix.InboundMessage{
		Network: runtime.network, AccountID: "owner", ReceiverID: "owner", PortalID: "thread", MessageID: id,
		RevisionID: "0", SenderID: "peer", SourceTime: sentAt, Text: text,
	}); err != nil {
		t.Fatal(err)
	}
}

func decodeBatch(t *testing.T, encoded string, err error) notify.Batch {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
	var batch notify.Batch
	if err := json.Unmarshal([]byte(encoded), &batch); err != nil {
		t.Fatal(err)
	}
	return batch
}

func runPushPass(t *testing.T, runtime *Runtime, after string, timeoutMs int) notify.Batch {
	t.Helper()
	encoded, err := runtime.TakePushNotifications(after, timeoutMs)
	return decodeBatch(t, encoded, err)
}

func TestPushPassStartsAfterTheArmedCursorAndAfterOpen(t *testing.T) {
	runtime := openPushRuntime(t, "facebook_messenger")
	saveIncoming(t, runtime, "before-arming", "seen in the app")
	// An M0 cursor names a sequence only; it has no floor.
	var newest int64
	if err := runtime.readers.QueryRow(`SELECT MAX(sequence) FROM local_event`).Scan(&newest); err != nil {
		t.Fatal(err)
	}
	armed := strconv.FormatInt(newest, 10)
	saveIncoming(t, runtime, "after-arming", "Lunch tomorrow?")
	batch := runPushPass(t, runtime, armed, 2000)
	if !batch.CaughtUp || len(batch.Chats) != 1 || len(batch.Chats[0].Lines) != 1 || batch.Chats[0].Lines[0].Text != "Lunch tomorrow?" {
		t.Fatalf("pass after the armed cursor: %+v", batch)
	}
	// Without a cursor a pass starts at what was stored before this runtime opened.
	fromOpen := runPushPass(t, runtime, "", 2000)
	if len(fromOpen.Chats) != 1 || len(fromOpen.Chats[0].Lines) != 2 || fromOpen.Cursor != batch.Cursor {
		t.Fatalf("pass from open: %+v", fromOpen)
	}
	empty := runPushPass(t, runtime, batch.Cursor, 2000)
	if len(empty.Chats) != 0 || empty.Cursor != batch.Cursor {
		t.Fatalf("a pass with nothing new: %+v", empty)
	}
}

func TestAnArmedCursorLeavesOutWhatWasSentBeforeArming(t *testing.T) {
	runtime := openPushRuntime(t, "facebook_messenger")
	before := time.Now().Add(-time.Hour)
	saveIncomingAt(t, runtime, "seen", "already in the app", before)
	armed, err := runtime.NotificationCursor()
	if err != nil || !pushCursor.MatchString(armed) || !strings.Contains(armed, "@") {
		t.Fatalf("armed cursor %q, %v", armed, err)
	}
	// History the source hands over after arming is old news; a message sent now is not.
	saveIncomingAt(t, runtime, "backfilled", "history from last week", before.Add(-7*24*time.Hour))
	saveIncomingAt(t, runtime, "fresh", "Are you coming?", time.Now().Add(time.Second))
	encoded, err := runtime.ReadNewNotifications(armed)
	live := decodeBatch(t, encoded, err)
	if !live.CaughtUp || len(live.Chats) != 1 || len(live.Chats[0].Lines) != 1 || live.Chats[0].Lines[0].Text != "Are you coming?" {
		t.Fatalf("live pass after arming: %+v", live)
	}
	if !strings.HasSuffix(live.Cursor, armed[strings.Index(armed, "@"):]) {
		t.Fatalf("the next cursor %q keeps the floor of %q", live.Cursor, armed)
	}
	// The push pass reads from the same cursor: what the live pass showed is not shown again.
	if again := runPushPass(t, runtime, live.Cursor, 2000); len(again.Chats) != 0 || again.Cursor != live.Cursor {
		t.Fatalf("a push pass after the live pass: %+v", again)
	}
	for _, refused := range []string{"x", "01", "1@", "1@x", "1@01", "-1"} {
		if _, err := runtime.ReadNewNotifications(refused); err != errNativeRequest {
			t.Fatalf("cursor %q: %v", refused, err)
		}
	}
	if err := runtime.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := runtime.ReadNewNotifications(live.Cursor); err == nil {
		t.Fatal("a closed runtime read notifications")
	}
}

func TestPushPassOnWhatsAppWithoutALinkedAccountDoesNotWait(t *testing.T) {
	runtime := openPushRuntime(t, "whatsapp")
	started := time.Now()
	batch := runPushPass(t, runtime, "", 5000)
	if !batch.CaughtUp || len(batch.Chats) != 0 || time.Since(started) > 3*time.Second {
		t.Fatalf("pass with no linked account: %+v after %v", batch, time.Since(started))
	}
}

func TestSourceOfflineWaitsForEveryAccountSinceItsLastConnection(t *testing.T) {
	var offline sourceOffline
	done := offline.wait(context.Background(), []string{"a", "b"})
	offline.set("a", true)
	offline.set("b", false)
	select {
	case <-done:
		t.Fatal("caught up before every account synced")
	case <-time.After(20 * time.Millisecond):
	}
	offline.set("b", true)
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("never caught up")
	}
	offline.set("a", false) // disconnected: a new pass waits again
	ctx, cancel := context.WithCancel(context.Background())
	again := offline.wait(ctx, []string{"a"})
	cancel()
	select {
	case <-again:
		t.Fatal("a disconnected account reported caught up")
	case <-time.After(20 * time.Millisecond):
	}
	none := offline.wait(context.Background(), nil)
	<-none
}

func TestSourceOfflineDoesNotWaitForAnAccountTheSourceLoggedOut(t *testing.T) {
	var offline sourceOffline
	offline.set("kept", true)
	done := offline.wait(context.Background(), []string{"kept", "gone"})
	select {
	case <-done:
		t.Fatal("caught up while an account was still syncing")
	case <-time.After(20 * time.Millisecond):
	}
	offline.logOut("gone")
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("a logged-out account held the pass")
	}
	// Linked again, the account is waited for until its offline sync completes.
	offline.linked("gone")
	ctx, cancel := context.WithCancel(context.Background())
	relinked := offline.wait(ctx, []string{"gone"})
	select {
	case <-relinked:
		t.Fatal("a relinked account counted as caught up before syncing")
	case <-time.After(20 * time.Millisecond):
	}
	cancel()
}

func TestPushWatchSignalsEverySubscriberWithoutBlocking(t *testing.T) {
	var watch pushWatch
	first, stopFirst := watch.subscribe()
	second, stopSecond := watch.subscribe()
	watch.signal()
	watch.signal()
	<-first
	<-second
	stopFirst()
	watch.signal()
	select {
	case <-first:
		t.Fatal("an unsubscribed waiter was signalled")
	default:
	}
	<-second
	stopSecond()
}

func TestRegisterSourcePushChecksTheHandleAndTheEndpoint(t *testing.T) {
	runtime := openPushRuntime(t, "whatsapp")
	request := func(endpoint, generation string) string {
		encoded, _ := json.Marshal(registerSourcePushRequest{Network: "whatsapp", ConnectionID: runtime.connectionID,
			Generation: generation, Endpoint: endpoint})
		return string(encoded)
	}
	endpoint := "https://relay.example.test/push/" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v"
	if got := callSend[registerSourcePushResponse](t, runtime, "registerSourcePush", request(endpoint, runtime.generation)); got != (registerSourcePushResponse{}) {
		t.Fatalf("no linked account registers nothing: %+v", got)
	}
	if _, err := runtime.Call("registerSourcePush", request(endpoint, "old-generation")); err == nil {
		t.Fatal("a stale handle registered")
	}
	for _, refused := range []string{"http://relay.example.test/push/x", "https://user@relay.example.test/push/x", "https://relay.example.test/push/x?y=1"} {
		if _, err := runtime.Call("registerSourcePush", request(refused, runtime.generation)); err == nil {
			t.Fatalf("endpoint %q was accepted", refused)
		}
	}
}
