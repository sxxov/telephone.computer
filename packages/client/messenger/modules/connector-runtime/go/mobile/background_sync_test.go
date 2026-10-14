package mobile

import (
	"encoding/json"
	"testing"
	"time"
)

func decodeBackgroundSync(t *testing.T, encoded string, err error) backgroundSync {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
	var result backgroundSync
	if err := json.Unmarshal([]byte(encoded), &result); err != nil {
		t.Fatal(err)
	}
	return result
}

func TestABackgroundDrainWithoutAServiceReturnsAtOnce(t *testing.T) {
	runtime := openPushRuntime(t, "instagram")
	if pending, err := runtime.SyncPending(); err != nil || pending || runtime.SyncRunning() {
		t.Fatalf("stopped service: pending %v running %v, %v", pending, runtime.SyncRunning(), err)
	}
	encoded, err := runtime.DrainSync()
	if got := decodeBackgroundSync(t, encoded, err); got != (backgroundSync{Idle: true, State: "stopped"}) {
		t.Fatalf("drain without a service = %+v", got)
	}
}

func TestABackgroundDrainEndsWhenTheHostStopsIt(t *testing.T) {
	runtime := openPushRuntime(t, "instagram")
	saveIncoming(t, runtime, "waiting", "for its window")
	config, _ := json.Marshal(map[string]string{"origin": "http://127.0.0.1:9", "appVersion": "1.2.3",
		"timezone": "UTC", "session": `{"session":{"value":"token","expiresAt":null}}`})
	if err := runtime.StartSync(string(config)); err != nil {
		t.Fatal(err)
	}
	defer runtime.StopSync()
	// The message's window waits out its quiet time, then the unreachable API: work is left within the budget.
	if pending, err := runtime.SyncPending(); err != nil || !pending || !runtime.SyncRunning() {
		t.Fatalf("running service with a window due: pending %v, %v", pending, err)
	}
	type drainAnswer struct {
		encoded string
		err     error
	}
	answers := make(chan drainAnswer, 1)
	go func() {
		encoded, err := runtime.DrainSync()
		answers <- drainAnswer{encoded, err}
	}()
	select {
	case <-answers:
		t.Fatal("drained while the window was still due")
	case <-time.After(200 * time.Millisecond):
	}
	runtime.StopDrain()
	select {
	case answer := <-answers:
		if got := decodeBackgroundSync(t, answer.encoded, answer.err); got.Idle || got.State != "running" {
			t.Fatalf("stopped drain = %+v", got)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("StopDrain did not end the drain")
	}
}
