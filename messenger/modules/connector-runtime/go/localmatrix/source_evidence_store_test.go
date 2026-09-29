package localmatrix

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
	"time"

	_ "github.com/mattn/go-sqlite3"
)

func TestSourceEditEvidencePersistsAtomicallyAndRejectsReplayConflicts(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "evidence.db")
	open := func() (*sql.DB, *Store) {
		db, err := sql.Open("sqlite3", path)
		if err != nil {
			t.Fatal(err)
		}
		db.SetMaxOpenConns(1)
		store, err := NewStore(ctx, db)
		if err != nil {
			db.Close()
			t.Fatal(err)
		}
		return db, store
	}
	db, store := open()
	message := InboundMessage{
		Network: "facebook_messenger", AccountID: "owner-a", PortalID: "chat-a", ReceiverID: "owner-a",
		MessageID: "source-a", PartID: "", RevisionID: "messenger_ls_edit:2", SenderID: "peer-a",
		SourceTime: time.Date(2026, 9, 29, 0, 0, 0, 0, time.UTC), Text: "edited",
		SourceEvidence: &SourceEditEvidence{Family: "messenger_ls_edit", Token: "2"},
	}
	eventID, err := store.SaveInbound(ctx, message)
	if err != nil {
		t.Fatal(err)
	}
	if replay, err := store.SaveInbound(ctx, message); err != nil || replay != eventID {
		t.Fatalf("exact evidence replay = %q, %v", replay, err)
	}
	message.Text = "conflicting edit"
	if _, err := store.SaveInbound(ctx, message); err == nil {
		t.Fatal("same source edit count accepted a conflicting body")
	}
	message.Text = "edited"
	message.SourceEvidence = nil
	if _, err := store.SaveInbound(ctx, message); err == nil {
		t.Fatal("replay stripped durable source edit evidence")
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	db, store = open()
	defer db.Close()
	message.SourceEvidence = &SourceEditEvidence{Family: "messenger_ls_edit", Token: "2"}
	if replay, err := store.SaveInbound(ctx, message); err != nil || replay != eventID {
		t.Fatalf("restart evidence replay = %q, %v", replay, err)
	}
	var family, token string
	if err := db.QueryRowContext(ctx, `SELECT family, token FROM local_source_evidence WHERE event_id=?`, eventID).Scan(&family, &token); err != nil || family != "messenger_ls_edit" || token != "2" {
		t.Fatalf("persisted source evidence = %q, %q, %v", family, token, err)
	}

	legacy := message
	legacy.MessageID = "legacy-a"
	legacy.SourceEvidence = nil
	if _, err := store.SaveInbound(ctx, legacy); err != nil {
		t.Fatal(err)
	}
	legacy.SourceEvidence = &SourceEditEvidence{Family: "messenger_ls_edit", Token: "2"}
	if _, err := store.SaveInbound(ctx, legacy); err == nil {
		t.Fatal("existing local observation was retroactively assigned source evidence")
	}
	var count int
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM local_source_evidence`).Scan(&count); err != nil || count != 1 {
		t.Fatalf("conflicting replays changed evidence count: %d, %v", count, err)
	}
}
