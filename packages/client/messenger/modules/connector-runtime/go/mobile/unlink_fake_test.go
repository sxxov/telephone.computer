//go:build fakeconnector

package mobile

import (
	"os"
	"path/filepath"
	"testing"
)

// The end-to-end build's scripted WhatsApp account unlinks like a real one:
// its chats are gone from the next open (M10). These run only in end-to-end
// builds: go test -tags "sqlite_fts5 fakeconnector" -run TestFakeConnectorUnlink ./mobile

func TestFakeConnectorUnlinkErasesThePairedAccountsChats(t *testing.T) {
	directory := t.TempDir()
	path := filepath.Join(directory, "whatsapp.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, fake := openFakeRuntime(t, path)
	accountID := pairFake(t, runtime, fake)
	if len(listFakeChats(t, runtime)) == 0 {
		t.Fatal("the paired account has no chats")
	}
	callNative[unlinkAccountResponse](t, runtime, "unlinkAccount", unlinkRequest(t, runtime, accountID))
	if got := connectorFiles(t, directory); len(got) != 1 || got[0] != "whatsapp.db" {
		t.Fatalf("connector directory after unlink = %v", got)
	}
	next, again := openFakeRuntime(t, path)
	if chats := listFakeChats(t, next); len(chats) != 0 {
		t.Fatalf("chats after unlink = %d", len(chats))
	}
	// The account can be paired again: nothing of it is left to review.
	if second := pairFake(t, next, again); second != accountID {
		t.Fatalf("paired again as %s", second)
	}
}
