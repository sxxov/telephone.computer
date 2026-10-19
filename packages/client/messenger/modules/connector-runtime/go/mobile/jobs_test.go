package mobile

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestTargetJobsAreAskedForThroughTheGeneratedBridge(t *testing.T) {
	path := filepath.Join(t.TempDir(), "whatsapp.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, err := openSource("whatsapp", path)
	if err != nil {
		t.Fatal(err)
	}
	defer runtime.Close()
	handle := map[string]any{"network": "whatsapp", "connectionId": runtime.connectionID, "generation": runtime.generation}
	call := func(method string, fields map[string]any) (string, error) {
		request := map[string]any{}
		for key, value := range handle {
			request[key] = value
		}
		for key, value := range fields {
			request[key] = value
		}
		encoded, _ := json.Marshal(request)
		return runtime.Call(method, string(encoded))
	}
	job := map[string]any{"jobId": "job-1", "kind": "refine", "accountId": "60123", "conversationId": "chat-a",
		"targetMessageId": "m1", "draft": map[string]any{"draftRevision": 2, "text": "hi", "instruction": ""}}
	// Without a running sync service nothing can be streamed, and the app reads why.
	answer, err := call("streamJob", job)
	if err != nil || answer != `{"code":"stopped","refined":null,"state":"failed"}` {
		t.Fatalf("stream without sync = %s, %v", answer, err)
	}
	answer, err = call("readJobStream", map[string]any{"jobId": "job-1"})
	if err != nil || !strings.Contains(answer, `"state":"failed"`) {
		t.Fatalf("read without sync = %s, %v", answer, err)
	}
	// Another handle's request, and a draft that breaks its bound, are refused.
	handle["generation"] = strings.Repeat("z", 48)
	if _, err := call("readJobStream", map[string]any{"jobId": "job-1"}); err == nil {
		t.Fatal("a stale handle was answered")
	}
	handle["generation"] = runtime.generation
	job["draft"] = map[string]any{"draftRevision": 2, "text": strings.Repeat("x", 4001), "instruction": ""}
	if _, err := call("streamJob", job); err == nil {
		t.Fatal("an oversized draft was accepted")
	}
}
