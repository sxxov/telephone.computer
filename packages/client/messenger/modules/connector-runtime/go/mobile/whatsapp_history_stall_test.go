package mobile

import (
	"context"
	"net/http"
	"slices"
	"testing"
	"time"

	devicesync "telephone.computer/connector-runtime/sync"
)

// guardHistoryDownloads has the account's chunk guard ask the fake host: the
// tests that point whatsmeow at it with SetTransport replace the media client's
// transport, and with it the guard.
func guardHistoryDownloads(t *testing.T, runtime *Runtime, accountID string, base http.RoundTripper) {
	t.Helper()
	source := runtime.whatsAppSource
	source.mu.RLock()
	capture, ok := source.captures[accountID]
	source.mu.RUnlock()
	if !ok || capture.guard == nil {
		t.Fatalf("no chunk guard on account %s", accountID)
	}
	capture.guard.mu.Lock()
	capture.guard.base = base
	capture.guard.mu.Unlock()
	capture.inner.SetMediaHTTPClient(&http.Client{Transport: capture.guard})
}

// WhatsApp tells the companion where a history chunk is kept and may have
// dropped it by the time the companion asks (an expired or lost blob). The
// owner's first real link sat at 0% and its chats appeared only when a live
// message arrived: upstream's history queue asks for its first notification
// again at once, for ever, and everything behind it waits. This runs the real
// connector against a fake phone whose media host has lost the first chunk,
// and reads what the person would see: the chunk behind it is imported, the
// host is not hammered, the phone is asked to send the lost chunk again, and
// when it does its chats arrive too.
func TestWhatsAppHistoryChunkWhoseBlobIsGoneDoesNotHoldBackTheChunksBehindIt(t *testing.T) {
	previous := historyChunkBackoff
	historyChunkBackoff = []time.Duration{time.Millisecond}
	t.Cleanup(func() { historyChunkBackoff = previous })
	server := startFakeWhatsApp(t)
	runtime := openWhatsAppSourceRuntime(t)
	runtime.whatsAppSource.Config.HistorySync.DispatchWait = 50 * time.Millisecond
	client := connectFakeWhatsApp(t, server, runtime, "60123456871")
	plan := historyPlan{Conversations: 6, Messages: 60, Payloads: 2, Seed: 3}
	// The first upload of the run is chunk 0's: the host loses it.
	server.expire("/v/t62.7118-24/upload-1")
	for payload := range plan.Payloads {
		if err := sendHistory(context.Background(), client, plan, payload, time.Now()); err != nil {
			t.Fatal(err)
		}
	}
	// Chunk 1 holds conversations 3 to 5 and is whole.
	eventually(t, "the conversations of the chunk that did arrive", func() (int, bool) {
		listed := listAllChats(t, runtime)
		return len(listed), len(listed) == plan.Conversations/2
	})
	resent := eventually(t, "the phone asked to send the lost chunk again", func() ([]string, bool) {
		asked := server.resent()
		return asked, len(asked) > 0
	})
	if !slices.Equal(resent, []string{"3EB0HISTORY0000"}) {
		t.Fatalf("the phone was asked to resend %v, want only the first chunk", resent)
	}
	// A blob the host says is gone is asked for a few times, not in a loop.
	if refused := server.refused(); refused > historyChunkGoneLimit {
		t.Fatalf("the lost chunk was asked for %d times, want at most %d", refused, historyChunkGoneLimit)
	}
	// The phone sends the chunk again, with a new blob; its chats arrive too.
	if err := sendHistory(context.Background(), client, plan, 0, time.Now()); err != nil {
		t.Fatal(err)
	}
	eventually(t, "every conversation once the lost chunk is sent again", func() (int, bool) {
		listed := listAllChats(t, runtime)
		return len(listed), len(listed) == plan.Conversations
	})
	history := eventually(t, "the checklist's view of the history", func() (devicesync.SourceHistory, bool) {
		view, err := runtime.syncSourceHistory(context.Background())
		return view, err == nil && view.Unavailable == 1
	})
	if history.Progress != 100 {
		t.Fatalf("progress = %d, want the furthest the phone reported (100)", history.Progress)
	}
}
