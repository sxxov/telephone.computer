package mobile

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

// Per-chat import coverage through the generated bridge (FT-10): pages in
// chat key order, a cursor that continues them, and the contract's bounds.

func TestChatCoverageIsReadThroughTheGeneratedBridgeAPageAtATime(t *testing.T) {
	path := filepath.Join(t.TempDir(), "instagram.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, err := Open("instagram", path)
	if err != nil {
		t.Fatal(err)
	}
	defer runtime.Close()
	for index := 1; index <= 3; index++ {
		payload := fmt.Sprintf(`{"windows":[],"discovered":%d,"fetched":%d,"processed":%d}`, index*10, index*10, index)
		if _, err := runtime.db.Exec(`INSERT INTO sync_queue (kind, chat_key, idempotency_key, state, attempts, next_attempt_at, payload)
			VALUES ('history_run', ?, ?, 'queued', 0, 0, ?)`, fmt.Sprintf("%064x", index), fmt.Sprintf("history:%d", index), payload); err != nil {
			t.Fatal(err)
		}
	}
	read := func(extra map[string]any) (readChatCoverageResponse, error) {
		body := map[string]any{"network": "instagram", "connectionId": runtime.connectionID, "generation": runtime.generation}
		for key, value := range extra {
			body[key] = value
		}
		request, _ := json.Marshal(body)
		answer, err := runtime.Call("readChatCoverage", string(request))
		var page readChatCoverageResponse
		if err == nil {
			err = json.Unmarshal([]byte(answer), &page)
		}
		return page, err
	}
	first, err := read(map[string]any{"limit": 2})
	if err != nil || len(first.Chats) != 2 || first.NextCursor == nil || *first.NextCursor != fmt.Sprintf("%064x", 2) ||
		first.Chats[0].ChatKey != fmt.Sprintf("%064x", 1) || first.Chats[0].Discovered != 10 || first.Chats[1].Processed != 2 {
		t.Fatalf("first page = %+v, %v", first, err)
	}
	second, err := read(map[string]any{"limit": 2, "cursor": *first.NextCursor})
	if err != nil || len(second.Chats) != 1 || second.NextCursor != nil || second.Chats[0].Discovered != 30 {
		t.Fatalf("second page = %+v, %v", second, err)
	}
	for _, bad := range []map[string]any{{"limit": 0}, {"limit": 101}, {"limit": 2, "cursor": ""}, {"limit": 2, "chatKey": "x"}, {}} {
		if _, err := read(bad); err == nil {
			t.Fatalf("request %v was accepted", bad)
		}
	}
	foreign, _ := json.Marshal(map[string]any{"network": "instagram", "connectionId": runtime.connectionID, "generation": "other", "limit": 2})
	if _, err := runtime.Call("readChatCoverage", string(foreign)); err == nil {
		t.Fatal("a read for another connector generation was accepted")
	}
}
