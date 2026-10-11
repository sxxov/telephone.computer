package localmatrix

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"

	_ "github.com/mattn/go-sqlite3"
)

func openOutboxTestStore(t *testing.T, path string) (*sql.DB, *Store) {
	t.Helper()
	db, err := sql.Open("sqlite3", path)
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	store, err := NewStore(context.Background(), db)
	if err != nil {
		_ = db.Close()
		t.Fatal(err)
	}
	return db, store
}

func testSendCommand(accountID, commandID string) SendCommand {
	return SendCommand{
		Network: "whatsapp", AccountID: accountID, CommandID: commandID,
		PortalID: "conversation-1", Text: "literal !bridge text",
	}
}

func TestSendOutboxReplayConflictAndRestart(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "connector.db")
	db, store := openOutboxTestStore(t, path)
	command := testSendCommand("account-a", "command-a")
	first, err := store.ClaimSend(ctx, command, "txn-first", "$event-first")
	if err != nil {
		t.Fatal(err)
	}
	if first.Status != SendQueued || first.SourceTransactionID != "txn-first" || first.EventID != "$event-first" {
		t.Fatalf("unexpected initial claim: %+v", first)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	db, store = openOutboxTestStore(t, path)
	defer db.Close()
	replay, err := store.ClaimSend(ctx, command, "txn-candidate", "$event-candidate")
	if err != nil {
		t.Fatal(err)
	}
	if replay.SourceTransactionID != first.SourceTransactionID || replay.EventID != first.EventID || replay.Status != SendQueued {
		t.Fatalf("replay did not return persisted claim: %+v", replay)
	}
	changed := command
	changed.Text = "changed payload"
	if _, err := store.ClaimSend(ctx, changed, "txn-third", "$event-third"); err == nil {
		t.Fatal("changed command payload reused an existing command ID")
	}
}

func TestSendOutboxAccountScopeAndReplyPartPresence(t *testing.T) {
	ctx := context.Background()
	db, store := openOutboxTestStore(t, filepath.Join(t.TempDir(), "connector.db"))
	defer db.Close()
	withoutPart := testSendCommand("account-a", "command-a")
	first, err := store.ClaimSend(ctx, withoutPart, "txn-a", "$event-a")
	if err != nil {
		t.Fatal(err)
	}
	withEmptyPart := withoutPart
	withEmptyPart.ReplyToMessageID = "reply-1"
	empty := ""
	withEmptyPart.ReplyToPartID = &empty
	if _, err := store.ClaimSend(ctx, withEmptyPart, "txn-b", "$event-b"); err == nil {
		t.Fatal("explicit-empty reply part changed an existing command payload")
	}
	withEmptyPart.CommandID = "command-b"
	second, err := store.ClaimSend(ctx, withEmptyPart, "txn-b", "$event-b")
	if err != nil {
		t.Fatal(err)
	}
	if first.Command.ReplyToPartID != nil || second.Command.ReplyToPartID == nil || *second.Command.ReplyToPartID != "" {
		t.Fatalf("nil and explicit-empty reply parts collapsed: first=%+v second=%+v", first.Command, second.Command)
	}

	otherAccount := testSendCommand("account-b", "command-a")
	if _, err := store.ClaimSend(ctx, otherAccount, "txn-other", "$event-other"); err != nil {
		t.Fatal(err)
	}
	if _, err := store.UpdateSendStatus(ctx, "account-b", "command-a", "txn-a", SendOutcomeUnknown); err == nil {
		t.Fatal("status update crossed account scope or transaction binding")
	}
	if record, err := store.UpdateSendStatus(ctx, "account-a", "command-a", first.SourceTransactionID, SendOutcomeUnknown); err != nil || record.Status != SendOutcomeUnknown {
		t.Fatalf("scoped status update: %+v, %v", record, err)
	}
}

func TestSendOutboxUncertainOutcomeRequiresReconciliation(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "connector.db")
	db, store := openOutboxTestStore(t, path)
	command := testSendCommand("account-a", "command-a")
	claimed, err := store.ClaimSend(ctx, command, "txn-a", "$event-a")
	if err != nil {
		t.Fatal(err)
	}
	unknown, err := store.UpdateSendStatus(ctx, "account-a", "command-a", claimed.SourceTransactionID, SendOutcomeUnknown)
	if err != nil || unknown.Status != SendOutcomeUnknown {
		t.Fatalf("record uncertain source outcome: %+v, %v", unknown, err)
	}
	replayedStatus, err := store.UpdateSendStatus(ctx, "account-a", "command-a", claimed.SourceTransactionID, SendOutcomeUnknown)
	if err != nil || replayedStatus.Status != SendOutcomeUnknown {
		t.Fatalf("status callback replay changed the outcome: %+v, %v", replayedStatus, err)
	}
	if _, err := store.UpdateSendStatus(ctx, "account-a", "command-a", claimed.SourceTransactionID, SendQueued); err == nil {
		t.Fatal("uncertain outcome was reset to queued without reconciliation")
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	db, store = openOutboxTestStore(t, path)
	defer db.Close()
	replayed, err := store.ClaimSend(ctx, command, "new-candidate", "$new-candidate")
	if err != nil || replayed.Status != SendOutcomeUnknown || replayed.SourceTransactionID != "txn-a" || replayed.EventID != "$event-a" {
		t.Fatalf("uncertain outcome was not durable: %+v, %v", replayed, err)
	}
	confirmed, err := store.UpdateSendStatus(ctx, "account-a", "command-a", "txn-a", SendSourceConfirmed)
	if err != nil || confirmed.Status != SendSourceConfirmed {
		t.Fatalf("reconcile source acceptance: %+v, %v", confirmed, err)
	}
	if _, err := store.UpdateSendStatus(ctx, "account-a", "command-a", "txn-a", SendRetryableFailure); err == nil {
		t.Fatal("source-confirmed command accepted an illegal transition")
	}
}

func TestSendOutboxValidatesBoundedPayload(t *testing.T) {
	ctx := context.Background()
	db, store := openOutboxTestStore(t, filepath.Join(t.TempDir(), "connector.db"))
	defer db.Close()
	command := testSendCommand("account-a", "command-a")
	command.Text = string(make([]byte, MaxTextBytes+1))
	if _, err := store.ClaimSend(ctx, command, "txn-a", "$event-a"); err == nil {
		t.Fatal("oversized text accepted")
	}
	command.Text = " \t\n "
	if _, err := store.ClaimSend(ctx, command, "txn-a", "$event-a"); err == nil {
		t.Fatal("blank-only text accepted")
	}
	command = testSendCommand("account-a", "command-b")
	part := "orphan-part"
	command.ReplyToPartID = &part
	if _, err := store.ClaimSend(ctx, command, "txn-b", "$event-b"); err == nil {
		t.Fatal("reply part without source message accepted")
	}
}
