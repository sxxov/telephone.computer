package mobile

import (
	"context"
	"encoding/json"
	"strings"
	"sync"
	"testing"
	"time"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/whatsmeow"
)

func TestCloseKeepsRuntimeOwnedUntilAcceptedSendLifetimeCompletes(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	login := loadOfflineWhatsAppLogin(t, runtime, "60123456821")
	outer, ok := login.Client.(*wa.WhatsAppClient)
	if !ok {
		t.Fatalf("offline login client = %T", login.Client)
	}
	inner := outer.Client
	if inner.IsConnected() || inner.IsLoggedIn() {
		t.Fatal("offline lifecycle fixture unexpectedly has a connected source client")
	}

	accepted, cancel := context.WithCancel(context.Background())
	runtime.mu.Lock()
	runtime.sendOps = map[*whatsmeow.Client]context.CancelFunc{inner: cancel}
	runtime.sendActive.Add(1)
	runtime.mu.Unlock()
	var releaseOnce sync.Once
	release := func() {
		releaseOnce.Do(func() {
			runtime.mu.Lock()
			delete(runtime.sendOps, inner)
			runtime.mu.Unlock()
			cancel()
			runtime.sendActive.Done()
		})
	}
	t.Cleanup(release)

	results := make(chan error, 2)
	go func() { results <- runtime.Close() }()
	deadline := time.Now().Add(time.Second)
	for {
		runtime.mu.Lock()
		closed := runtime.closed
		runtime.mu.Unlock()
		if closed {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("Close did not close admission")
		}
		time.Sleep(5 * time.Millisecond)
	}
	go func() { results <- runtime.Close() }()

	var identity struct {
		ConnectionID string `json:"connectionId"`
		Generation   string `json:"generation"`
	}
	if err := json.Unmarshal([]byte(runtime.Identity()), &identity); err != nil {
		t.Fatal(err)
	}
	encodedCommand, err := json.Marshal(sendCommand{
		Version: 1, ConnectionID: identity.ConnectionID, Generation: identity.Generation,
		CommandID: "closed-send-command",
		Chat:      chatRef{Network: "whatsapp", AccountID: string(login.ID), ConversationID: "conversation"},
		Text:      "must not dispatch after close",
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := runtime.SendLocalMessage(identity.ConnectionID, identity.Generation, string(encodedCommand)); err == nil {
		t.Fatal("closed runtime admitted a send")
	}

	for range 2 {
		select {
		case closeErr := <-results:
			if closeErr == nil || !strings.Contains(closeErr.Error(), "pending drain") {
				t.Fatalf("undrained Close result = %v", closeErr)
			}
		case <-time.After(7 * time.Second):
			t.Fatal("Close did not return its bounded pending result")
		}
	}
	select {
	case <-accepted.Done():
	default:
		t.Fatal("Close did not cancel the accepted send context")
	}
	if runtime.CloseComplete() {
		t.Fatal("CloseComplete became true before the accepted operation drained")
	}
	if err := runtime.db.PingContext(context.Background()); err != nil {
		t.Fatalf("runtime DB closed before accepted operation drained: %v", err)
	}

	release()
	select {
	case <-runtime.closeDone:
	case <-time.After(3 * time.Second):
		t.Fatal("finalizer did not complete after accepted operation drained")
	}
	if !runtime.CloseComplete() {
		t.Fatal("CloseComplete remained false after finalizer completion")
	}
	if err := runtime.db.PingContext(context.Background()); err == nil {
		t.Fatal("runtime DB remained open after finalizer completion")
	}
	if err := runtime.Close(); err != nil {
		t.Fatalf("repeated completed Close = %v", err)
	}
	if !runtime.CloseComplete() {
		t.Fatal("repeated Close changed completed state")
	}
}
