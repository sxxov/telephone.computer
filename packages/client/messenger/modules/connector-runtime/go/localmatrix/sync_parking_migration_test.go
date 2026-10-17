package localmatrix

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
	"time"

	_ "github.com/mattn/go-sqlite3"
)

func openParkingStore(t *testing.T) (*sql.DB, *Store) {
	t.Helper()
	db, err := sql.Open("sqlite3", filepath.Join(t.TempDir(), "parking.db")+"?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = db.Close() })
	store, err := NewStore(context.Background(), db)
	if err != nil {
		t.Fatal(err)
	}
	return db, store
}

// Upgrade 27 adds a chat's parking reason, its history wait and its activity to a database at version 26: a chat
// that was parked stays parked as not entitled, and the reason refuses what the service never writes.
func TestSyncParkingUpgradeKeepsParkedChatsAndAddsTheirColumns(t *testing.T) {
	ctx := context.Background()
	db, _ := openParkingStore(t)
	key := "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90"
	if _, err := db.ExecContext(ctx, `ALTER TABLE sync_chat DROP COLUMN parked_for;
		ALTER TABLE sync_chat DROP COLUMN history_after;
		ALTER TABLE sync_chat DROP COLUMN activity;
		INSERT INTO sync_chat (chat_key, network, account_id, portal_id, eligible_after)
			VALUES ('`+key+`', 'whatsapp', 'account-a', 'chat-a', 5000);
		UPDATE local_schema_version SET version = 26, compat = 26`); err != nil {
		t.Fatal(err)
	}
	if _, err := NewStore(ctx, db); err != nil {
		t.Fatalf("upgrade to 27: %v", err)
	}
	assertLocalSchemaVersion(t, ctx, db, 27)
	var eligibleAfter, historyAfter int64
	var parkedFor, activity string
	if err := db.QueryRowContext(ctx, `SELECT eligible_after, parked_for, history_after, activity FROM sync_chat WHERE chat_key = ?`, key).
		Scan(&eligibleAfter, &parkedFor, &historyAfter, &activity); err != nil {
		t.Fatal(err)
	}
	if eligibleAfter != 5000 || parkedFor != "" || historyAfter != 0 || activity != "" {
		t.Fatalf("row after the upgrade: %d %q %d %q", eligibleAfter, parkedFor, historyAfter, activity)
	}
	if _, err := db.ExecContext(ctx, `UPDATE sync_chat SET parked_for = 'quota_exhausted', history_after = 9000`); err != nil {
		t.Fatalf("the reasons the service writes: %v", err)
	}
	if _, err := db.ExecContext(ctx, `UPDATE sync_chat SET parked_for = 'made_up'`); err == nil {
		t.Error("an unknown parking reason was stored")
	}
	if _, err := db.ExecContext(ctx, `UPDATE sync_chat SET history_after = -1`); err == nil {
		t.Error("a negative history wait was stored")
	}
}

func TestChatActivityIsTheNewestOrdinaryMessagesTimeInFixedWidthOrder(t *testing.T) {
	ctx := context.Background()
	db, store := openParkingStore(t)
	save := func(portal, id, revision string, at time.Time) {
		t.Helper()
		_, err := store.SaveInbound(ctx, InboundMessage{Network: "whatsapp", AccountID: "owner-a", PortalID: portal,
			ReceiverID: "owner-a", MessageID: id, RevisionID: revision, SenderID: "peer", SourceTime: at, Text: id})
		if err != nil {
			t.Fatal(err)
		}
	}
	day := 24 * time.Hour
	base := time.Date(2026, 9, 1, 8, 0, 0, 0, time.UTC)
	// The quiet chat's last message is old; the busy chat's newest ordinary message is later; an edit of the quiet
	// chat's message is not a new message and does not make the chat active again.
	save("quiet", "q1", "0", base)
	save("busy", "b1", "0", base.Add(2*day))
	save("busy", "b2", "0", base.Add(9*day))
	save("quiet", "q1", "1", base.Add(30*day))
	keyOf := func(portal string) string { return ChatKey("whatsapp", "owner-a", portal) }
	quiet, err := ChatActivity(ctx, db, keyOf("quiet"))
	if err != nil {
		t.Fatal(err)
	}
	busy, err := ChatActivity(ctx, db, keyOf("busy"))
	if err != nil {
		t.Fatal(err)
	}
	if quiet == "" || busy == "" || busy <= quiet {
		t.Fatalf("activity of the quiet chat %q and the busy one %q: the busy chat is not the newer", quiet, busy)
	}
	if len(quiet) != len(busy) {
		t.Fatalf("activity keys %q and %q are not fixed width", quiet, busy)
	}
	empty, err := ChatActivity(ctx, db, keyOf("unknown"))
	if err != nil || empty != "" {
		t.Fatalf("an unknown chat's activity = %q, %v", empty, err)
	}
}
