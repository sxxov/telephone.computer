package localmatrix

import (
	"context"
	"database/sql"
	"path/filepath"
	"strings"
	"testing"

	_ "github.com/mattn/go-sqlite3"
	"go.mau.fi/util/dbutil"
)

const (
	legacyConnectionID = "0123456789abcdef0123456789abcdef0123456789abcdef"
	legacyLinkEpoch    = "abcdef0123456789abcdef0123456789abcdef0123456789"
	legacyClosedAt     = "2026-10-02T03:04:05Z"
	legacyDigest       = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
)

func TestUploadWindowMigrationPreservesSchemaEightRowsAndConstrainsWindows(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "upload-window-migration.db")
	db, err := sql.Open("sqlite3", path)
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	defer func() { _ = db.Close() }()

	createNativeBaseForUpgradeTest(t, ctx, db)
	legacyWrapped, err := dbutil.NewWithDB(db, "sqlite3")
	if err != nil {
		t.Fatal(err)
	}
	if err := legacyWrapped.Child("local_schema_version", localUpgrades[:8], nil).Upgrade(ctx); err != nil {
		t.Fatalf("apply actual embedded upgrades 001-008: %v", err)
	}
	var version int
	if err := db.QueryRowContext(ctx, `SELECT version FROM local_schema_version`).Scan(&version); err != nil || version != 8 {
		t.Fatalf("pre-migration version = %d, %v; want 8", version, err)
	}
	seedSchemaEightRows(t, ctx, db)
	before := readLegacyRows(t, ctx, db)

	store, err := NewStore(ctx, db)
	if err != nil {
		t.Fatalf("migrate populated schema 8 to latest: %v", err)
	}
	if store.ConnectionID() != legacyConnectionID {
		t.Fatalf("connection identity changed: %q", store.ConnectionID())
	}
	assertLatestSchemaPreserved(t, ctx, db, before, 0)

	assertUploadWindowConstraints(t, ctx, db)
	if _, err := db.ExecContext(ctx, `DELETE FROM local_upload_window`); err != nil {
		t.Fatal(err)
	}
	if _, err := store.OpenUploadWindow(ctx, "whatsapp", "account-a", 0); err != nil {
		t.Fatalf("open upload window from preserved schema 8 observations: %v", err)
	}
	windows, err := store.ListUploadWindows(ctx, "whatsapp", "account-a", 0, 100)
	if err != nil || len(windows) != 1 {
		t.Fatalf("list committed window before restart: windows=%+v err=%v", windows, err)
	}
	windowID := windows[0].ID
	if _, members, err := store.ReadUploadWindow(ctx, "whatsapp", "account-a", windowID); err != nil || len(members) != 2 {
		t.Fatalf("read committed window before restart: members=%+v err=%v", members, err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	db, err = sql.Open("sqlite3", path)
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	store, err = NewStore(ctx, db)
	if err != nil {
		t.Fatalf("repeat NewStore after restart: %v", err)
	}
	assertLatestSchemaPreserved(t, ctx, db, before, 1)
	windows, err = store.ListUploadWindows(ctx, "whatsapp", "account-a", 0, 100)
	if err != nil || len(windows) != 1 || windows[0].ID != windowID {
		t.Fatalf("recover committed window after restart: windows=%+v err=%v", windows, err)
	}
	if _, members, err := store.ReadUploadWindow(ctx, "whatsapp", "account-a", windowID); err != nil || len(members) != 2 {
		t.Fatalf("verify recovered window after restart: members=%+v err=%v", members, err)
	}
}

// This is the pre-upgrade Store schema needed to execute the real embedded 001-008
// upgrade table. Production NewStore owns creation of these base tables.
func createNativeBaseForUpgradeTest(t *testing.T, ctx context.Context, db *sql.DB) {
	t.Helper()
	_, err := db.ExecContext(ctx, `
		CREATE TABLE local_event (
			sequence INTEGER PRIMARY KEY AUTOINCREMENT,
			event_id TEXT NOT NULL UNIQUE,
			network TEXT NOT NULL,
			account_id TEXT NOT NULL,
			portal_id TEXT NOT NULL,
			receiver_id TEXT NOT NULL,
			message_id TEXT NOT NULL,
			part_id TEXT NOT NULL,
			revision_id TEXT NOT NULL,
			sender_id TEXT NOT NULL,
			source_time TEXT NOT NULL,
			text TEXT NOT NULL,
			reply_to_id TEXT NOT NULL,
			reply_to_part_id TEXT,
			media_handle TEXT NOT NULL,
			UNIQUE (network, account_id, portal_id, receiver_id, message_id, part_id, revision_id)
		);
		CREATE INDEX local_event_account_sequence ON local_event(network, account_id, sequence);
		CREATE TABLE local_send_outbox (
			network TEXT NOT NULL,
			account_id TEXT NOT NULL,
			command_id TEXT NOT NULL,
			payload TEXT NOT NULL,
			source_transaction_id TEXT NOT NULL,
			event_id TEXT NOT NULL,
			status TEXT NOT NULL CHECK (status IN ('queued', 'source_confirmed', 'retryable_failure', 'permanent_failure', 'outcome_unknown')),
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL,
			PRIMARY KEY (account_id, command_id),
			UNIQUE (network, account_id, source_transaction_id),
			UNIQUE (network, account_id, event_id)
		);
		CREATE TABLE local_identity (
			singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
			connection_id TEXT NOT NULL UNIQUE
		);
		INSERT INTO local_identity VALUES (1, '`+legacyConnectionID+`');
		INSERT INTO local_event (sequence, event_id, network, account_id, portal_id, receiver_id,
			message_id, part_id, revision_id, sender_id, source_time, text, reply_to_id,
			reply_to_part_id, media_handle)
		VALUES (3, 'legacy-event-a', 'whatsapp', 'account-a', 'portal-a', 'account-a',
			'message-a', '', '0', 'sender-a', '2026-09-30T00:00:00Z', 'retained text', '', NULL, 'media-a');
	`)
	if err != nil {
		t.Fatalf("create pre-upgrade native base: %v", err)
	}
}

func seedSchemaEightRows(t *testing.T, ctx context.Context, db *sql.DB) {
	t.Helper()
	_, err := db.ExecContext(ctx, `
		INSERT INTO local_account_lineage
			(network, account_id, bridge_id, owner_id, connection_id, attempt_id, epoch, recorded_at)
		VALUES ('whatsapp', 'account-a', 'bridge-a', 'owner-a', '`+legacyConnectionID+`',
			'attempt-a', '`+legacyLinkEpoch+`', '2026-09-30T00:00:00Z');
		UPDATE local_event SET link_epoch='`+legacyLinkEpoch+`' WHERE event_id='legacy-event-a';
		INSERT INTO local_message_removal
			(sequence, event_id, network, account_id, portal_id, receiver_id, message_id, observed_at, link_epoch)
		VALUES (7, 'legacy-removal-a', 'whatsapp', 'account-a', 'portal-a', 'account-a',
			'message-removed', '2026-10-01T00:00:00Z', '`+legacyLinkEpoch+`');
		UPDATE local_observation_cursor SET last_sequence=7 WHERE id=1;
	`)
	if err != nil {
		t.Fatalf("seed populated schema 8 rows: %v", err)
	}
}

type schemaEightRows struct {
	eventID, network, accountID, portalID, receiverID, messageID, partID, revisionID string
	text, mediaHandle, eventEpoch                                                    string
	removalID, removalEpoch                                                          string
	eventSequence, removalSequence, cursor                                           int64
	connectionID, lineageEpoch                                                       string
}

func readLegacyRows(t *testing.T, ctx context.Context, db *sql.DB) schemaEightRows {
	t.Helper()
	rows := schemaEightRows{}
	if err := db.QueryRowContext(ctx, `SELECT sequence,event_id,network,account_id,portal_id,receiver_id,
		message_id,part_id,revision_id,text,media_handle,link_epoch FROM local_event WHERE event_id='legacy-event-a'`).Scan(
		&rows.eventSequence, &rows.eventID, &rows.network, &rows.accountID, &rows.portalID,
		&rows.receiverID, &rows.messageID, &rows.partID, &rows.revisionID, &rows.text, &rows.mediaHandle, &rows.eventEpoch); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRowContext(ctx, `SELECT sequence,event_id,link_epoch FROM local_message_removal WHERE event_id='legacy-removal-a'`).Scan(
		&rows.removalSequence, &rows.removalID, &rows.removalEpoch); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRowContext(ctx, `SELECT last_sequence FROM local_observation_cursor WHERE id=1`).Scan(&rows.cursor); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRowContext(ctx, `SELECT connection_id FROM local_identity WHERE singleton=1`).Scan(&rows.connectionID); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRowContext(ctx, `SELECT epoch FROM local_account_lineage WHERE network='whatsapp' AND account_id='account-a'`).Scan(&rows.lineageEpoch); err != nil {
		t.Fatal(err)
	}
	return rows
}

func assertLatestSchemaPreserved(t *testing.T, ctx context.Context, db *sql.DB, before schemaEightRows, expectedWindows int) {
	t.Helper()
	var version int
	if err := db.QueryRowContext(ctx, `SELECT version FROM local_schema_version`).Scan(&version); err != nil || version != 16 {
		t.Fatalf("migrated local schema version = %d, %v; want 16", version, err)
	}
	assertLocalSchemaCompatibility(t, ctx, db, 16)
	after := readLegacyRows(t, ctx, db)
	if after != before {
		t.Fatalf("schema 8 owner-local rows changed during migration\nbefore: %+v\nafter:  %+v", before, after)
	}
	var windowRows int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM local_upload_window`).Scan(&windowRows); err != nil || windowRows != expectedWindows {
		t.Fatalf("upload window count = %d, %v; want %d", windowRows, err, expectedWindows)
	}
}

func assertUploadWindowConstraints(t *testing.T, ctx context.Context, db *sql.DB) {
	t.Helper()
	insert := `INSERT INTO local_upload_window
		(connection_id, network, account_id, link_epoch, after_sequence, through_sequence,
		member_count, identity_digest, closed_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
	valid := []any{legacyConnectionID, "whatsapp", "account-a", legacyLinkEpoch, int64(0), int64(7), 2, legacyDigest, legacyClosedAt}
	if _, err := db.ExecContext(ctx, insert, valid...); err != nil {
		t.Fatalf("insert valid bounded upload window: %v", err)
	}
	unknownEpoch := append([]any(nil), valid...)
	unknownEpoch[3] = nil
	unknownEpoch[4] = int64(9)
	unknownEpoch[5] = int64(10)
	unknownEpoch[6] = 1
	if _, err := db.ExecContext(ctx, insert, unknownEpoch...); err != nil {
		t.Fatalf("insert valid unknown-epoch upload window: %v", err)
	}
	invalid := []struct {
		name  string
		index int
		value any
	}{
		{"connection id hex", 0, "z123456789abcdef0123456789abcdef0123456789abcdef"},
		{"network", 1, "unknown"},
		{"empty account", 2, ""},
		{"account nul", 2, "account\x00a"},
		{"account utf8 byte bound", 2, strings.Repeat("é", 129)},
		{"epoch hex", 3, "zbcdef0123456789abcdef0123456789abcdef0123456789"},
		{"negative after", 4, int64(-1)},
		{"empty interval", 5, int64(0)},
		{"zero members", 6, 0},
		{"too many members", 6, 101},
		{"digest hex", 7, "z123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"},
	}
	for _, check := range invalid {
		t.Run(check.name, func(t *testing.T) {
			values := append([]any(nil), valid...)
			after := int64(100 + check.index*2)
			values[4] = after
			values[5] = after + 1
			values[check.index] = check.value
			if _, err := db.ExecContext(ctx, insert, values...); err == nil {
				t.Fatalf("invalid %s was accepted", check.name)
			}
		})
	}
	duplicate := append([]any(nil), valid...)
	if _, err := db.ExecContext(ctx, insert, duplicate...); err == nil {
		t.Fatal("duplicate scope and after cursor was accepted")
	}
}
