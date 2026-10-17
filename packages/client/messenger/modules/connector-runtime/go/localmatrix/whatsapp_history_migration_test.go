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

func TestWhatsAppHistoryMigrationPreservesRowsAndBoundsProtectedMetadata(t *testing.T) {
	ctx := context.Background()
	db, err := sql.Open("sqlite3", filepath.Join(t.TempDir(), "whatsapp-history.db")+"?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	defer func() { _ = db.Close() }()
	createNativeBaseForUpgradeTest(t, ctx, db)
	wrapper, err := dbutil.NewWithDB(db, "sqlite3")
	if err != nil {
		t.Fatal(err)
	}
	if err := wrapper.Child("local_schema_version", localUpgrades[:14], nil).Upgrade(ctx); err != nil {
		t.Fatalf("apply actual embedded upgrades 001-014: %v", err)
	}
	assertLocalSchemaVersion(t, ctx, db, 14)
	assertLocalSchemaCompatibility(t, ctx, db, 14)
	seedSchemaEightRows(t, ctx, db)
	before := readLegacyRows(t, ctx, db)
	if _, err := db.ExecContext(ctx, `INSERT INTO local_account_lineage
		(network,account_id,bridge_id,owner_id,connection_id,attempt_id,epoch,recorded_at)
		VALUES ('whatsapp','account-b','bridge-b','owner-b',?,'attempt-b',?,'2026-10-05T00:00:00Z')`,
		legacyConnectionID, strings.Repeat("b", 48)); err != nil {
		t.Fatalf("seed unrelated lineage: %v", err)
	}

	if _, err := NewStore(ctx, db); err != nil {
		t.Fatalf("upgrade populated schema 14 to 18: %v", err)
	}
	assertLocalSchemaVersion(t, ctx, db, 26)
	assertLocalSchemaCompatibility(t, ctx, db, 26)
	if after := readLegacyRows(t, ctx, db); after != before {
		t.Fatalf("schema 14 protected rows changed during migration\nbefore: %+v\nafter:  %+v", before, after)
	}
	assertWhatsAppHistoryMigrationSchema(t, ctx, db)

	validNotice := []any{"whatsapp", "@owner:telephone.computer.local", "account-a", legacyLinkEpoch, int64(1),
		"notification-a", "/history/path", strings.Repeat("m", 32), strings.Repeat("s", 32), strings.Repeat("e", 32),
		int64(1024), int64(0), int64(1), strings.Repeat("p", 32), "2026-10-05T12:00:00.000000000Z", nil}
	insertNotice := `INSERT INTO local_whatsapp_history_notice
		(network,owner_id,account_id,link_epoch,capture_generation,source_notification_id,direct_path,
		media_key,file_sha256,file_enc_sha256,file_length,sync_type,metadata_bytes,projection_sha256,observed_at,original_message_id)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
	if _, err := db.ExecContext(ctx, insertNotice, validNotice...); err != nil {
		t.Fatalf("insert in-cap notice: %v", err)
	}
	for _, invalid := range []struct {
		name string
		edit func([]any)
	}{
		{"metadata bytes", func(row []any) { row[12] = int64(65537) }},
		{"account byte cap", func(row []any) { row[2] = strings.Repeat("a", 257) }},
		{"direct path byte cap", func(row []any) { row[6] = "/" + strings.Repeat("p", 2048) }},
		{"file length cap", func(row []any) { row[10] = int64(8388609) }},
	} {
		t.Run("notice cap/"+invalid.name, func(t *testing.T) {
			row := append([]any(nil), validNotice...)
			row[5] = "invalid-" + invalid.name
			invalid.edit(row)
			if _, err := db.ExecContext(ctx, insertNotice, row...); err == nil {
				t.Fatalf("invalid %s notice was accepted", invalid.name)
			}
		})
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO local_whatsapp_history_gap
		(network,account_id,link_epoch,reason,observed_count,first_observed_at,last_observed_at)
		VALUES ('whatsapp','account-a',?,'inline_payload',1,'2026-10-05T00:00:00Z','2026-10-05T00:00:00Z'),
		('whatsapp','account-b',?,'inline_payload',1,'2026-10-05T00:00:00Z','2026-10-05T00:00:00Z')`,
		legacyLinkEpoch, strings.Repeat("b", 48)); err != nil {
		t.Fatalf("insert scoped gap rows: %v", err)
	}
	for _, reason := range []string{"invalid_metadata", "metadata_over_limit", "queue_full", "identity_conflict"} {
		if _, err := db.ExecContext(ctx, `INSERT INTO local_whatsapp_history_gap
			(network,account_id,link_epoch,reason,observed_count,first_observed_at,last_observed_at)
			VALUES ('whatsapp','account-b',?,?,1,'2026-10-05T00:00:00Z','2026-10-05T00:00:00Z')`,
			strings.Repeat("b", 48), reason); err != nil {
			t.Fatalf("insert allowed gap reason %q: %v", reason, err)
		}
	}
	for _, boundary := range []struct {
		name    string
		value   any
		wantErr bool
	}{
		{name: "absent", value: nil},
		{name: "present empty", value: ""},
		{name: "256 UTF-8 bytes", value: strings.Repeat("é", 128)},
		{name: "257 UTF-8 bytes", value: strings.Repeat("é", 128) + "x", wantErr: true},
	} {
		t.Run("original message ID/"+boundary.name, func(t *testing.T) {
			row := append([]any(nil), validNotice...)
			row[5] = "original-id-" + boundary.name
			row[15] = boundary.value
			_, err := db.ExecContext(ctx, insertNotice, row...)
			if boundary.wantErr && err == nil {
				t.Fatal("257-byte original message ID was accepted")
			}
			if !boundary.wantErr && err != nil {
				t.Fatalf("valid original message ID boundary rejected: %v", err)
			}
		})
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO local_whatsapp_history_gap
		(network,account_id,link_epoch,reason,observed_count,first_observed_at,last_observed_at)
		VALUES ('whatsapp','account-a',?,'expired',1,'2026-10-05T00:00:00Z','2026-10-05T00:00:00Z')`, legacyLinkEpoch); err == nil {
		t.Fatal("unsupported expired gap reason was accepted")
	}
	if _, err := db.ExecContext(ctx, `DELETE FROM local_account_lineage WHERE network='whatsapp' AND account_id='account-a'`); err != nil {
		t.Fatal(err)
	}
	var noticeCount, accountAGaps, accountBGaps int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM local_whatsapp_history_notice`).Scan(&noticeCount); err != nil || noticeCount != 0 {
		t.Fatalf("lineage deletion left notice rows=%d err=%v", noticeCount, err)
	}
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM local_whatsapp_history_gap WHERE account_id='account-a'`).Scan(&accountAGaps); err != nil || accountAGaps != 0 {
		t.Fatalf("lineage deletion left account A gaps=%d err=%v", accountAGaps, err)
	}
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM local_whatsapp_history_gap WHERE account_id='account-b'`).Scan(&accountBGaps); err != nil || accountBGaps != 5 {
		t.Fatalf("lineage deletion changed account B gaps=%d err=%v", accountBGaps, err)
	}
}

func TestWhatsAppHistoryMigrationFailureRollsBack(t *testing.T) {
	ctx := context.Background()
	db, err := sql.Open("sqlite3", filepath.Join(t.TempDir(), "whatsapp-history-failed.db")+"?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	defer func() { _ = db.Close() }()
	createNativeBaseForUpgradeTest(t, ctx, db)
	wrapper, err := dbutil.NewWithDB(db, "sqlite3")
	if err != nil {
		t.Fatal(err)
	}
	if err := wrapper.Child("local_schema_version", localUpgrades[:14], nil).Upgrade(ctx); err != nil {
		t.Fatalf("apply actual embedded upgrades 001-014: %v", err)
	}
	seedSchemaEightRows(t, ctx, db)
	if _, err := db.ExecContext(ctx, `CREATE TABLE local_whatsapp_history_notice (conflict TEXT NOT NULL);
		INSERT INTO local_whatsapp_history_notice VALUES ('preserve-me')`); err != nil {
		t.Fatal(err)
	}
	if _, err := NewStore(ctx, db); err == nil {
		t.Fatal("conflicting notice table did not stop schema 15 migration")
	}
	assertLocalSchemaVersion(t, ctx, db, 14)
	assertLocalSchemaCompatibility(t, ctx, db, 14)
	var marker string
	if err := db.QueryRowContext(ctx, `SELECT conflict FROM local_whatsapp_history_notice`).Scan(&marker); err != nil || marker != "preserve-me" {
		t.Fatalf("failed migration changed conflicting table marker=%q err=%v", marker, err)
	}
	if after := readLegacyRows(t, ctx, db); after.eventID != "legacy-event-a" || after.removalID != "legacy-removal-a" {
		t.Fatalf("failed migration changed populated legacy rows: %+v", after)
	}
	var lineageIndex int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name='local_account_lineage_exact_epoch'`).Scan(&lineageIndex); err != nil || lineageIndex != 0 {
		t.Fatalf("failed migration retained partial lineage index count=%d err=%v", lineageIndex, err)
	}
}

func assertWhatsAppHistoryMigrationSchema(t *testing.T, ctx context.Context, db *sql.DB) {
	t.Helper()
	var ownerIndex, noticeIndex, expiryColumn int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name='local_account_lineage_exact_epoch'`).Scan(&ownerIndex); err != nil || ownerIndex != 1 {
		t.Fatalf("exact lineage index count=%d err=%v", ownerIndex, err)
	}
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name='local_whatsapp_history_notice_order'`).Scan(&noticeIndex); err != nil || noticeIndex != 1 {
		t.Fatalf("notice order index count=%d err=%v", noticeIndex, err)
	}
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM pragma_table_info('local_whatsapp_history_notice') WHERE name IN ('expires_at','expired_at')`).Scan(&expiryColumn); err != nil || expiryColumn != 0 {
		t.Fatalf("notice expiry columns=%d err=%v", expiryColumn, err)
	}
	var noticeDDL, gapDDL string
	if err := db.QueryRowContext(ctx, `SELECT sql FROM sqlite_master WHERE type='table' AND name='local_whatsapp_history_notice'`).Scan(&noticeDDL); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRowContext(ctx, `SELECT sql FROM sqlite_master WHERE type='table' AND name='local_whatsapp_history_gap'`).Scan(&gapDDL); err != nil {
		t.Fatal(err)
	}
	for _, required := range []string{"metadata_bytes BETWEEN 1 AND 65536", "file_length BETWEEN 1 AND 8388608", "FOREIGN KEY(network, account_id, link_epoch)"} {
		if !strings.Contains(noticeDDL, required) {
			t.Errorf("notice DDL missing %q", required)
		}
	}
	for _, required := range []string{"observed_count BETWEEN 1", "inline_payload", "invalid_metadata", "metadata_over_limit", "queue_full", "identity_conflict", "FOREIGN KEY(network, account_id, link_epoch)"} {
		if !strings.Contains(gapDDL, required) {
			t.Errorf("gap DDL missing %q", required)
		}
	}
	var cascadeFKs int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM pragma_foreign_key_list('local_whatsapp_history_notice') WHERE "table"='local_account_lineage' AND on_delete='CASCADE'`).Scan(&cascadeFKs); err != nil || cascadeFKs != 3 {
		t.Errorf("notice lineage FK cascade columns=%d err=%v; want three-column scope", cascadeFKs, err)
	}
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM pragma_foreign_key_list('local_whatsapp_history_gap') WHERE "table"='local_account_lineage' AND on_delete='CASCADE'`).Scan(&cascadeFKs); err != nil || cascadeFKs != 3 {
		t.Errorf("gap lineage FK cascade columns=%d err=%v; want three-column scope", cascadeFKs, err)
	}
}
