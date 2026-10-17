package localmatrix

import (
	"context"
	"database/sql"
	"encoding/json"
	"math"
	"path/filepath"
	"strings"
	"testing"

	_ "github.com/mattn/go-sqlite3"
	"go.mau.fi/util/dbutil"
)

func TestSendStatusMigrationPreservesLegacyOutboxAndAllocatesOrdinals(t *testing.T) {
	ctx := context.Background()
	db, err := sql.Open("sqlite3", filepath.Join(t.TempDir(), "send-status-migration.db")+"?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	defer db.Close()
	createNativeBaseForUpgradeTest(t, ctx, db)
	wrapper, err := dbutil.NewWithDB(db, "sqlite3")
	if err != nil {
		t.Fatal(err)
	}
	if err := wrapper.Child("local_schema_version", localUpgrades[:15], nil).Upgrade(ctx); err != nil {
		t.Fatalf("apply actual upgrades 001-015: %v", err)
	}
	command := testSendCommand("account-a", "legacy-command")
	command.Text = "literal !bridge 中文 മലയാളം 🙂\n"
	payload, err := json.Marshal(command)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.ExecContext(ctx, `INSERT INTO local_send_outbox(network,account_id,command_id,payload,source_transaction_id,event_id,status,created_at,updated_at,dispatch_started)
		VALUES(?,?,?,?,?,?,'outcome_unknown','2026-10-01T00:00:00Z','2026-10-01T00:00:01Z',1)`,
		command.Network, command.AccountID, command.CommandID, string(payload), "legacy-raw", "$legacy-event")
	if err != nil {
		t.Fatal(err)
	}
	var rowID int64
	if err := db.QueryRowContext(ctx, `SELECT rowid FROM local_send_outbox WHERE account_id=? AND command_id=?`, command.AccountID, command.CommandID).Scan(&rowID); err != nil {
		t.Fatal(err)
	}

	store, err := NewStore(ctx, db)
	if err != nil {
		t.Fatalf("migrate to schema 18: %v", err)
	}
	assertLocalSchemaVersion(t, ctx, db, 26)
	assertLocalSchemaCompatibility(t, ctx, db, 26)
	var gotPayload, rawID, eventID string
	var status string
	var started int
	var sequence int64
	var epoch sql.NullString
	err = db.QueryRowContext(ctx, `SELECT payload,source_transaction_id,event_id,status,dispatch_started,send_sequence,send_link_epoch
		FROM local_send_outbox WHERE account_id=? AND command_id=?`, command.AccountID, command.CommandID).
		Scan(&gotPayload, &rawID, &eventID, &status, &started, &sequence, &epoch)
	if err != nil {
		t.Fatal(err)
	}
	if gotPayload != string(payload) || rawID != "legacy-raw" || eventID != "$legacy-event" || status != string(SendOutcomeUnknown) || started != 1 || sequence != rowID || epoch.Valid {
		t.Fatalf("legacy outbox changed: payload-equal=%t raw=%q event=%q status=%q started=%d ordinal=%d epoch-valid=%t rowid=%d",
			gotPayload == string(payload), rawID, eventID, status, started, sequence, epoch.Valid, rowID)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO local_account_lineage(network,account_id,bridge_id,owner_id,connection_id,attempt_id,epoch,recorded_at)
		VALUES('whatsapp','account-a','telephone-computer-whatsapp',? ,?,'attempt-a',?,'2026-10-01T00:00:00Z')`, OwnerID, store.ConnectionID(), legacyLinkEpoch); err != nil {
		t.Fatal(err)
	}
	if _, _, err := store.ClaimLinkedSend(ctx, command, "legacy-raw", "$legacy-event", legacyLinkEpoch); err == nil {
		t.Fatal("legacy row without lineage was replayed as a linked send")
	}
	var cursor int64
	if err := db.QueryRowContext(ctx, `SELECT sequence FROM local_send_cursor WHERE singleton=1`).Scan(&cursor); err != nil || cursor != rowID {
		t.Fatalf("migration ordinal counter=%d, %v; want legacy rowid %d", cursor, err, rowID)
	}

	newCommand := testSendCommand("account-a", "new-command")
	newRecord, err := store.ClaimSend(ctx, newCommand, "new-raw", "$new-event")
	if err != nil {
		t.Fatalf("claim new legacy-compatible command: %v", err)
	}
	if newRecord.Sequence != rowID+1 || newRecord.LinkEpoch != nil {
		t.Fatalf("new command sequence/lineage = %d/%v, want %d/nil", newRecord.Sequence, newRecord.LinkEpoch, rowID+1)
	}
	replay, err := store.ClaimSend(ctx, newCommand, "other-raw", "$other-event")
	if err != nil || replay.Sequence != newRecord.Sequence || replay.SourceTransactionID != "new-raw" {
		t.Fatalf("exact replay changed persisted record: %+v, %v", replay, err)
	}
	if err := db.QueryRowContext(ctx, `SELECT sequence FROM local_send_cursor WHERE singleton=1`).Scan(&cursor); err != nil || cursor != rowID+1 {
		t.Fatalf("replay advanced send cursor to %d, %v", cursor, err)
	}

	var indexSQL string
	if err := db.QueryRowContext(ctx, `SELECT sql FROM sqlite_master WHERE type='index' AND name='local_send_chat_page'`).Scan(&indexSQL); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(indexSQL, "json_extract(payload,'$.PortalID')") || !strings.Contains(indexSQL, "send_sequence DESC") {
		t.Fatalf("chat page index expression changed: %s", indexSQL)
	}
	planRows, err := db.QueryContext(ctx, `EXPLAIN QUERY PLAN SELECT command_id FROM local_send_outbox
		WHERE network=? AND account_id=? AND json_extract(payload,'$.PortalID')=? AND send_sequence<? ORDER BY send_sequence DESC LIMIT ?`,
		"whatsapp", "account-a", "conversation-1", int64(math.MaxInt64), 17)
	if err != nil {
		t.Fatal(err)
	}
	var plan strings.Builder
	for planRows.Next() {
		var id, parent, notUsed int
		var detail string
		if err := planRows.Scan(&id, &parent, &notUsed, &detail); err != nil {
			planRows.Close()
			t.Fatal(err)
		}
		plan.WriteString(detail)
	}
	if err := planRows.Close(); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(plan.String(), "local_send_chat_page") {
		t.Fatalf("chat page query did not use the expression index: %s", plan.String())
	}
}

func TestSendStatusOrdinalOverflowRefusesClaimWithoutMutation(t *testing.T) {
	ctx := context.Background()
	db, store := openOutboxTestStore(t, filepath.Join(t.TempDir(), "send-status-overflow.db"))
	defer db.Close()
	if _, err := db.ExecContext(ctx, `UPDATE local_send_cursor SET sequence=? WHERE singleton=1`, int64(math.MaxInt64)); err != nil {
		t.Fatal(err)
	}
	command := testSendCommand("account-a", "overflow-command")
	if _, err := store.ClaimSend(ctx, command, "overflow-raw", "$overflow-event"); err == nil {
		t.Fatal("send claim succeeded after ordinal reached signed int64 maximum")
	}
	var rows, cursor int64
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM local_send_outbox WHERE account_id=? AND command_id=?`, command.AccountID, command.CommandID).Scan(&rows); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRowContext(ctx, `SELECT sequence FROM local_send_cursor WHERE singleton=1`).Scan(&cursor); err != nil {
		t.Fatal(err)
	}
	if rows != 0 || cursor != math.MaxInt64 {
		t.Fatalf("overflow refusal mutated outbox/cursor: rows=%d cursor=%d", rows, cursor)
	}
}

func TestSendStatusMigrationRejectsMalformedLegacyPortalPayloadAtomically(t *testing.T) {
	ctx := context.Background()
	db, err := sql.Open("sqlite3", filepath.Join(t.TempDir(), "send-status-invalid-legacy.db")+"?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	defer db.Close()
	createNativeBaseForUpgradeTest(t, ctx, db)
	wrapper, err := dbutil.NewWithDB(db, "sqlite3")
	if err != nil {
		t.Fatal(err)
	}
	if err := wrapper.Child("local_schema_version", localUpgrades[:15], nil).Upgrade(ctx); err != nil {
		t.Fatalf("apply actual upgrades 001-015: %v", err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO local_send_outbox(network,account_id,command_id,payload,source_transaction_id,event_id,status,created_at,updated_at)
		VALUES('whatsapp','account-a','broken','{broken','raw-broken','$broken','queued','now','now')`); err != nil {
		t.Fatal(err)
	}
	if _, err := NewStore(ctx, db); err == nil {
		t.Fatal("migration accepted malformed legacy JSON used by the chat expression index")
	}
	assertLocalSchemaVersion(t, ctx, db, 15)
	var count int
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM sqlite_master WHERE type='table' AND name='local_send_cursor'`).Scan(&count); err != nil || count != 0 {
		t.Fatalf("failed migration left send cursor table: count=%d err=%v", count, err)
	}
	var payload string
	if err := db.QueryRowContext(ctx, `SELECT payload FROM local_send_outbox WHERE command_id='broken'`).Scan(&payload); err != nil || payload != "{broken" {
		t.Fatalf("failed migration changed malformed payload: %q, %v", payload, err)
	}
}

func TestSendStatusMigrationRejectsNonpositiveLegacyRowIDAtomically(t *testing.T) {
	for _, rowID := range []int64{0, -1} {
		name := "zero"
		if rowID < 0 {
			name = "negative"
		}
		t.Run(name, func(t *testing.T) {
			ctx := context.Background()
			db, err := sql.Open("sqlite3", filepath.Join(t.TempDir(), "send-status-invalid-rowid.db")+"?_foreign_keys=on")
			if err != nil {
				t.Fatal(err)
			}
			db.SetMaxOpenConns(1)
			defer db.Close()
			createNativeBaseForUpgradeTest(t, ctx, db)
			wrapper, err := dbutil.NewWithDB(db, "sqlite3")
			if err != nil {
				t.Fatal(err)
			}
			if err := wrapper.Child("local_schema_version", localUpgrades[:15], nil).Upgrade(ctx); err != nil {
				t.Fatalf("apply actual upgrades 001-015: %v", err)
			}
			_, err = db.ExecContext(ctx, `INSERT INTO local_send_outbox(rowid,network,account_id,command_id,payload,source_transaction_id,event_id,status,created_at,updated_at)
				VALUES(?, 'whatsapp','account-a','invalid-rowid','{}','raw-invalid','$invalid','queued','now','now')`, rowID)
			if err != nil {
				t.Fatalf("seed legacy outbox rowid %d: %v", rowID, err)
			}
			if _, err := NewStore(ctx, db); err == nil {
				t.Fatalf("migration accepted legacy outbox rowid %d", rowID)
			}
			assertLocalSchemaVersion(t, ctx, db, 15)
			var count int
			if err := db.QueryRowContext(ctx, `SELECT count(*) FROM sqlite_master WHERE type='table' AND name='local_send_cursor'`).Scan(&count); err != nil || count != 0 {
				t.Fatalf("failed migration left send cursor table: count=%d err=%v", count, err)
			}
			var storedID int64
			var payload string
			if err := db.QueryRowContext(ctx, `SELECT rowid,payload FROM local_send_outbox WHERE command_id='invalid-rowid'`).Scan(&storedID, &payload); err != nil || storedID != rowID || payload != "{}" {
				t.Fatalf("failed migration changed legacy rowid/payload: rowid=%d payload=%q err=%v", storedID, payload, err)
			}
		})
	}
}
