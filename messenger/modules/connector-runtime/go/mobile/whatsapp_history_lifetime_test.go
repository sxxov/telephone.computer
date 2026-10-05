package mobile

import (
	"context"
	"math"
	"strings"
	"sync"
	"testing"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"telephone.computer/connector-runtime/localmatrix"
)

// A fresh wrapper loads the actual persisted offline login through the public
// upstream loader. It shares the fixture's protected Store but never Connects.
func loadSavedWhatsAppHistoryObserver(t *testing.T, generation uint64, lineage bool) (*Runtime, *nativeWhatsAppConnector, *whatsAppHistoryObserver) {
	t.Helper()
	runtime := openWhatsAppSourceRuntime(t)
	login := loadOfflineWhatsAppLogin(t, runtime, "60123456901")
	if lineage {
		if _, err := runtime.store.RecordFirstWhatsAppLineage(context.Background(), string(runtime.bridge.ID), string(login.ID), "saved-observer"); err != nil {
			t.Fatal(err)
		}
	}
	saved, err := runtime.bridge.DB.UserLogin.GetByID(context.Background(), login.ID)
	if err != nil || saved == nil {
		t.Fatalf("saved synthetic login missing: %v", err)
	}
	source := newNativeWhatsAppConnector()
	source.WhatsAppConnector = runtime.whatsAppSource.WhatsAppConnector
	source.historyStore = runtime.store
	root, cancel := context.WithCancel(context.Background())
	source.historyCtx = root
	source.version = generation
	t.Cleanup(func() { cancel(); source.closeWhatsAppHistoryObservers() })
	restored := &bridgev2.UserLogin{UserLogin: saved, Bridge: runtime.bridge, User: login.User, Log: login.Log}
	if err := source.LoadUserLogin(context.Background(), restored); err != nil {
		t.Fatal(err)
	}
	source.mu.RLock()
	observer := source.observers[string(login.ID)]
	capture, captured := source.captures[string(login.ID)]
	source.mu.RUnlock()
	if !captured || capture.inner.IsConnected() || capture.inner.IsLoggedIn() {
		t.Fatal("saved synthetic load failed capture or unexpectedly gained source transport")
	}
	return runtime, source, observer
}

func TestWhatsAppHistorySavedLoginAttachesPublicHookOnlyWithExistingLineage(t *testing.T) {
	for _, lineage := range []bool{false, true} {
		t.Run(map[bool]string{false: "without_lineage", true: "with_lineage"}[lineage], func(t *testing.T) {
			runtime, source, observer := loadSavedWhatsAppHistoryObserver(t, 0, lineage)
			if !lineage {
				if observer != nil {
					t.Fatal("legacy saved login without lineage armed a hook")
				}
				return
			}
			if observer == nil || observer.handlerID == 0 {
				t.Fatal("saved-login observer hook was not registered")
			}
			if got := source.handleWhatsAppHistoryEvent(observer, validWhatsAppHistoryEvent(observer.scope.AccountID, "saved-notice")); got != whatsAppHistoryCallbackOutcome(localmatrix.WhatsAppHistoryStored) {
				t.Fatalf("saved-login production callback=%q", got)
			}
			observer.cancel()
			if !observer.capture.inner.RemoveEventHandler(observer.handlerID) {
				t.Fatal("public hook registration was not present")
			}
			observer.active.Wait()
			if observer.capture.inner.RemoveEventHandler(observer.handlerID) {
				t.Fatal("public hook remained after removal")
			}
			var rows int
			if err := runtime.db.QueryRow(`SELECT count(*) FROM local_whatsapp_history_notice`).Scan(&rows); err != nil || rows != 1 {
				t.Fatalf("retained saved notice=%d, %v", rows, err)
			}
		})
	}
}

func TestWhatsAppHistorySignedGenerationGatePreservesPreparationCapture(t *testing.T) {
	_, source, observer := loadSavedWhatsAppHistoryObserver(t, math.MaxInt64, true)
	if observer != nil {
		t.Fatal("signed-overflow generation armed an observer")
	}
	source.mu.RLock()
	capture := source.captures["60123456901"]
	source.mu.RUnlock()
	if capture.version != uint64(math.MaxInt64)+1 {
		t.Fatal("observer gate changed the uint64 preparation generation")
	}
}

func TestWhatsAppHistoryCloseRetainsDBUntilEnteredCallbackDrains(t *testing.T) {
	runtime, _, observer := newWhatsAppHistoryObserverFixture(t, "60123456902")
	observer.handlerID = observer.capture.inner.AddEventHandlerWithSuccessStatus(func(raw any) bool {
		_ = runtime.whatsAppSource.handleWhatsAppHistoryEvent(observer, raw)
		return true
	})
	// This finite fixture holds an already-entered callback count. It proves
	// finalizer ownership for a non-draining callback, not a source dispatch hang.
	observer.active.Add(1)
	var release sync.Once
	t.Cleanup(func() { release.Do(observer.active.Done) })
	results := make(chan error, 2)
	go func() { results <- runtime.Close() }()
	go func() { results <- runtime.Close() }()
	for range 2 {
		select {
		case err := <-results:
			if err == nil || !strings.Contains(err.Error(), "pending drain") {
				t.Fatalf("undrained close=%v", err)
			}
		case <-time.After(7 * time.Second):
			t.Fatal("foreground close did not return")
		}
	}
	select {
	case <-runtime.closeDone:
		t.Fatal("finalizer closed before callback drain")
	default:
	}
	if err := runtime.db.PingContext(context.Background()); err != nil {
		t.Fatalf("DB closed before drain: %v", err)
	}
	if observer.ctx.Err() == nil {
		t.Fatal("Close did not cancel observer lifecycle")
	}
	release.Do(observer.active.Done)
	if err := runtime.Close(); err != nil {
		t.Fatalf("final drained close=%v", err)
	}
	if err := runtime.db.PingContext(context.Background()); err == nil {
		t.Fatal("drained DB remains open")
	}
	if err := runtime.Close(); err != nil {
		t.Fatalf("repeated completed close=%v", err)
	}
}
