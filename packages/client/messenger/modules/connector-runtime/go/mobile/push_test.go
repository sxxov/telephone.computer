package mobile

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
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
	runtime, err := Open(network, path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = runtime.Close() })
	return runtime
}

func saveIncoming(t *testing.T, runtime *Runtime, id, text string) {
	t.Helper()
	if _, err := runtime.store.SaveInbound(context.Background(), localmatrix.InboundMessage{
		Network: runtime.network, AccountID: "owner", ReceiverID: "owner", PortalID: "thread", MessageID: id,
		RevisionID: "0", SenderID: "peer", SourceTime: time.Date(2026, 10, 14, 8, 0, 0, 0, time.UTC), Text: text,
	}); err != nil {
		t.Fatal(err)
	}
}

func runPushPass(t *testing.T, runtime *Runtime, after string, timeoutMs int) notify.Batch {
	t.Helper()
	encoded, err := runtime.TakePushNotifications(after, timeoutMs)
	if err != nil {
		t.Fatal(err)
	}
	var batch notify.Batch
	if err := json.Unmarshal([]byte(encoded), &batch); err != nil {
		t.Fatal(err)
	}
	return batch
}

func TestPushPassStartsAfterTheArmedCursorAndAfterOpen(t *testing.T) {
	runtime := openPushRuntime(t, "facebook_messenger")
	saveIncoming(t, runtime, "before-arming", "seen in the app")
	armed, err := runtime.NotificationCursor()
	if err != nil || armed == "0" {
		t.Fatalf("armed cursor %q, %v", armed, err)
	}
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
