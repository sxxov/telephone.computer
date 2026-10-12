package localmatrix

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

// The vectors are computed by the server's digest("chat_key.v1", ...), and
// tests/common/contracts/chat-key.unit.test.ts checks them there.
func TestChatKeyMatchesSharedServerVectors(t *testing.T) {
	_, source, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("resolve test source path")
	}
	root := filepath.Join(filepath.Dir(source), "..", "..", "..", "..", "..", "..", "..")
	data, err := os.ReadFile(filepath.Join(root, "tests", "fixtures", "chat-key.json"))
	if err != nil {
		t.Fatalf("read shared chat key vectors: %v", err)
	}
	var fixture struct {
		Vectors []struct {
			Name           string `json:"name"`
			Network        string `json:"network"`
			AccountID      string `json:"accountId"`
			ConversationID string `json:"conversationId"`
			ChatKey        string `json:"chatKey"`
		} `json:"vectors"`
	}
	if err := json.Unmarshal(data, &fixture); err != nil || len(fixture.Vectors) < 8 {
		t.Fatalf("decode shared chat key vectors: %d, %v", len(fixture.Vectors), err)
	}
	for _, vector := range fixture.Vectors {
		if got := ChatKey(vector.Network, vector.AccountID, vector.ConversationID); got != vector.ChatKey {
			t.Errorf("%s: chat key %s, want %s", vector.Name, got, vector.ChatKey)
		}
	}
}
