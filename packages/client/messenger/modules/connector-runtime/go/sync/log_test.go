package sync

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	stdsync "sync"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

// messageText is what a user reads in a chat: no log line may carry any of it.
const messageText = "see you at 8, 明天见"

var messageFragments = []string{messageText, "see you", "明天见"}

func TestJSONLogKeepsOnlyAllowlistedIDShapedFields(t *testing.T) {
	var out bytes.Buffer
	JSONLog(&out)("sync.window_streamed", Fields{
		"chatKey": strings.Repeat("a", 64), "count": 3, "durationMs": int64(12),
		"text": messageText, "code": messageText, "kind": "edit", "nested": map[string]any{"text": "x"},
	})
	var line map[string]any
	if err := json.Unmarshal(out.Bytes(), &line); err != nil {
		t.Fatal(err)
	}
	want := map[string]any{"event": "sync.window_streamed", "chatKey": strings.Repeat("a", 64), "count": float64(3),
		"durationMs": float64(12), "kind": "edit"}
	if fmt.Sprint(line) != fmt.Sprint(want) {
		t.Fatalf("line = %v", line)
	}
}

// loggedLine is one call the service made to its logger.
type loggedLine struct {
	event  string
	fields Fields
}

// TestMessageTextNeverReachesTheSyncLog syncs a live window, a media message
// whose bytes and fetch error quote the text, a context call answered with
// it and an edit, then fails if the text reaches any log field. Every field
// must also survive JSONLog's allowlist, so none is silently dropped.
func TestMessageTextNeverReachesTheSyncLog(t *testing.T) {
	db, store := openTestStore(t)
	sent := time.Now().Add(-time.Hour).UTC()
	saveMessage(t, store, "m0", sent, messageText)
	for index, handle := range []string{"media-ok", "media-broken"} {
		if _, err := store.SaveInbound(context.Background(), localmatrix.InboundMessage{
			Network: testChat.Network, AccountID: testChat.AccountID, PortalID: testChat.PortalID,
			ReceiverID: testChat.AccountID, MessageID: handle, RevisionID: "0", SenderID: "peer",
			SourceTime: sent.Add(time.Duration(index+1) * time.Second), Text: messageText, MediaHandle: handle,
		}); err != nil {
			t.Fatal(err)
		}
	}
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	api.contextQuery = json.RawMessage(`{"kind":"ids"}`)
	cfg := testConfig(db, api, clock)
	var mu stdsync.Mutex
	var lines []loggedLine
	cfg.Log = func(event string, fields Fields) {
		mu.Lock()
		defer mu.Unlock()
		lines = append(lines, loggedLine{event, fields})
	}
	cfg.Context = func(context.Context, string, []byte) ([]byte, error) {
		return json.Marshal(map[string]any{"kind": "ids", "status": "ok", "text": messageText})
	}
	cfg.Media = func(_ context.Context, _ localmatrix.ChatScope, handle string, _ int) (*Media, error) {
		if handle == "media-broken" {
			return nil, errors.New("download failed for " + messageText)
		}
		return &Media{Mime: "text/plain", Bytes: []byte(messageText)}, nil
	}
	service, hints := startTestService(t, cfg, store)
	awaitStatus(t, hints, func() bool { return itemsIn(t, db, "done") == 1 })
	if reply := <-api.contextReply; !strings.Contains(string(reply), messageText) {
		t.Fatalf("context reply = %s", reply)
	}
	// One context call is enough; the edit's job streams without one.
	api.mu.Lock()
	api.contextQuery = nil
	api.mu.Unlock()
	insertEdit(t, db, "m0", "rev-2", messageText+" (edited)", sent.Add(time.Minute))
	service.Notify(testChat.Key())
	awaitStatus(t, hints, func() bool { return itemsIn(t, db, "done") == 3 && service.locks.count() == 0 })
	service.Stop()

	mu.Lock()
	defer mu.Unlock()
	events := map[string]bool{}
	var out bytes.Buffer
	for _, line := range lines {
		events[line.event] = true
		for key, value := range line.fields {
			if !logFieldNames[key] || !keptValue(value) {
				t.Errorf("%s: field %s=%v would be dropped; allowlist it or log something else", line.event, key, value)
			}
		}
		JSONLog(&out)(line.event, line.fields)
		for _, fragment := range messageFragments {
			if strings.Contains(fmt.Sprint(line.fields), fragment) {
				t.Errorf("%s logged message text: %v", line.event, line.fields)
			}
		}
	}
	for _, event := range []string{"sync.started", "sync.planned", "sync.window_streamed", "sync.context_answered",
		"sync.attachment_unavailable", "sync.item_done", "sync.stopped"} {
		if !events[event] {
			t.Errorf("no %s line; logged %v", event, events)
		}
	}
	for _, fragment := range messageFragments {
		if strings.Contains(out.String(), fragment) {
			t.Fatalf("the JSON log carries message text:\n%s", out.String())
		}
	}
}
