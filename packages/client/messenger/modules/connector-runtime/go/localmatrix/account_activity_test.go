package localmatrix

import (
	"context"
	"database/sql"
	"fmt"
	"testing"
	"time"
)

func openActivityStore(t *testing.T) (context.Context, *sql.DB) {
	t.Helper()
	ctx := context.Background()
	db, err := sql.Open("sqlite3", ":memory:?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = db.Close() })
	if _, err := NewStore(ctx, db); err != nil {
		t.Fatal(err)
	}
	return ctx, db
}

func insertActivityEvent(t *testing.T, db *sql.DB, number int, account, observed string) {
	t.Helper()
	var value any
	if observed != "" {
		value = observed
	}
	_, err := db.Exec(`INSERT INTO local_event (event_id, network, account_id, portal_id, receiver_id, message_id, part_id, revision_id,
		sender_id, source_time, text, reply_to_id, media_handle, observed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		fmt.Sprintf("$event-%d", number), "whatsapp", account, "portal", account, fmt.Sprintf("message-%d", number), "", "0",
		"sender", "2026-10-01T00:00:00Z", "", "", "", value)
	if err != nil {
		t.Fatal(err)
	}
}

// The runtime starts an account's quiet count from this (platform policy
// upkeep, C130): the newest event's first local observation, else the time
// the account was first paired, else nothing.
func TestAccountLastDataIsTheNewestEventThenTheLinkTime(t *testing.T) {
	ctx, db := openActivityStore(t)
	zero, err := ReadAccountLastDataAt(ctx, db, "whatsapp", "100")
	if err != nil || !zero.IsZero() {
		t.Fatalf("an account the store knows nothing of = %v, %v", zero, err)
	}

	linked := time.Date(2026, 10, 1, 8, 0, 0, 0, time.UTC)
	if _, err := db.Exec(`INSERT INTO local_account_lineage (network, account_id, bridge_id, owner_id, connection_id, attempt_id, epoch, recorded_at)
		VALUES ('whatsapp', '100', ?, ?, ?, 'attempt', ?, ?)`, WhatsAppBridgeID, OwnerID, fmt.Sprintf("%048x", 1), fmt.Sprintf("%048x", 2), linked.Format(time.RFC3339Nano)); err != nil {
		t.Fatal(err)
	}
	if got, err := ReadAccountLastDataAt(ctx, db, "whatsapp", "100"); err != nil || !got.Equal(linked) {
		t.Fatalf("an account with no events = %v, %v, want its link time %v", got, err, linked)
	}

	older := time.Date(2026, 10, 2, 9, 0, 0, 0, time.UTC)
	newer := time.Date(2026, 10, 5, 9, 30, 0, 123456789, time.UTC)
	insertActivityEvent(t, db, 1, "100", older.Format(time.RFC3339Nano))
	insertActivityEvent(t, db, 2, "100", newer.Format(time.RFC3339Nano))
	// Rows from before observation times were kept, another account's events,
	// and a value that is not a time are not evidence for this account.
	insertActivityEvent(t, db, 3, "100", "")
	insertActivityEvent(t, db, 4, "200", time.Date(2026, 10, 9, 0, 0, 0, 0, time.UTC).Format(time.RFC3339Nano))
	if got, err := ReadAccountLastDataAt(ctx, db, "whatsapp", "100"); err != nil || !got.Equal(newer) {
		t.Fatalf("an account with events = %v, %v, want the newest observation %v", got, err, newer)
	}
	insertActivityEvent(t, db, 5, "100", "not a time")
	if got, err := ReadAccountLastDataAt(ctx, db, "whatsapp", "100"); err != nil || !got.Equal(linked) {
		t.Fatalf("an unreadable newest value = %v, %v, want the link time %v", got, err, linked)
	}
}

// A WhatsApp send of this phone is saved as the account's own message by the
// runtime, not told by the source (send_echo.go): it does not reset the quiet
// count, while the person's message before it does.
func TestAccountLastDataIsNoSendOfThisPhone(t *testing.T) {
	ctx, db := openActivityStore(t)
	heard := time.Date(2026, 10, 2, 9, 0, 0, 0, time.UTC)
	insertActivityEvent(t, db, 1, "100", heard.Format(time.RFC3339Nano))
	insertActivityEvent(t, db, 2, "100", heard.Add(time.Hour).Format(time.RFC3339Nano))
	at := heard.Add(time.Hour).Format(time.RFC3339Nano)
	if _, err := db.Exec(`INSERT INTO local_send_outbox (network, account_id, command_id, payload, source_transaction_id, event_id, status,
		created_at, updated_at, send_sequence, send_link_epoch, dispatch_started, echo_event_id)
		VALUES ('whatsapp', '100', 'command-1', '{}', '3EB0000000000000000001', '$send-1', 'source_confirmed', ?, ?, 1, ?, 1, '$event-2')`,
		at, at, fmt.Sprintf("%048x", 1)); err != nil {
		t.Fatal(err)
	}
	if got, err := ReadAccountLastDataAt(ctx, db, "whatsapp", "100"); err != nil || !got.Equal(heard) {
		t.Fatalf("an account whose newest message is its own send = %v, %v, want the person's message %v", got, err, heard)
	}
}
