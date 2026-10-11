package localmatrix

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"

	"go.mau.fi/util/dbutil"
)

func TestPaidChatPreparationMigrationPreservesSchemaNineAndConstrainsRows(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "paid-chat-preparation-migration.db")
	db, err := sql.Open("sqlite3", path+"?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	defer func() { _ = db.Close() }()
	createNativeBaseForUpgradeTest(t, ctx, db)
	wrapped, err := dbutil.NewWithDB(db, "sqlite3")
	if err != nil {
		t.Fatal(err)
	}
	if err := wrapped.Child("local_schema_version", localUpgrades[:9], nil).Upgrade(ctx); err != nil {
		t.Fatalf("apply actual embedded upgrades 001-009: %v", err)
	}
	var version int
	if err := db.QueryRowContext(ctx, `SELECT version FROM local_schema_version`).Scan(&version); err != nil || version != 9 {
		t.Fatalf("pre-migration schema version=%d, %v; want 9", version, err)
	}
	seedSchemaEightRows(t, ctx, db)
	before := readLegacyRows(t, ctx, db)
	legacyStore := &Store{db: db, connectionID: legacyConnectionID}
	window, err := legacyStore.OpenUploadWindow(ctx, "whatsapp", "account-a", 0)
	if err != nil || window == nil {
		t.Fatalf("create genuine v9 upload window: window=%+v err=%v", window, err)
	}
	store, err := NewStore(ctx, db)
	if err != nil {
		t.Fatalf("migrate actual schema 9 to latest: %v", err)
	}
	if store.ConnectionID() != legacyConnectionID {
		t.Fatalf("connection identity changed: %q", store.ConnectionID())
	}
	assertLatestSchemaPreserved(t, ctx, db, before, 1)
	var migrated UploadWindow
	if err := db.QueryRowContext(ctx, `SELECT window_id,connection_id,network,account_id,link_epoch,after_sequence,
		through_sequence,member_count,identity_digest,closed_at FROM local_upload_window WHERE window_id=?`, window.ID).Scan(
		&migrated.ID, &migrated.ConnectionID, &migrated.Network, &migrated.AccountID, &migrated.LinkEpoch,
		&migrated.AfterSequence, &migrated.ThroughSequence, &migrated.MemberCount, &migrated.IdentityDigest, &migrated.ClosedAt); err != nil {
		t.Fatal(err)
	}
	if migrated.ID != window.ID || migrated.ConnectionID != window.ConnectionID || migrated.Network != window.Network ||
		migrated.AccountID != window.AccountID || migrated.LinkEpoch == nil || window.LinkEpoch == nil || *migrated.LinkEpoch != *window.LinkEpoch ||
		migrated.AfterSequence != window.AfterSequence || migrated.ThroughSequence != window.ThroughSequence ||
		migrated.MemberCount != window.MemberCount || migrated.IdentityDigest != window.IdentityDigest || migrated.ClosedAt != window.ClosedAt {
		t.Fatalf("v9 upload window changed during migration: before=%+v after=%+v", window, migrated)
	}

	insertScope := `INSERT INTO local_paid_prep_scope(control_origin,actor_id,installation_id,registration_id,source_link_id,
		owner_connection_id,local_connection_id,network,account_id,link_epoch,group_id,portal_id,assignment_id,
		group_access_revision,selection_revision,assignment_epoch,selection_mode)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
	scopeArgs := []any{"https://control.example", "actor-a", "installation-a", "registration-a", "link-a", "owner-a",
		legacyConnectionID, "whatsapp", "account-a", legacyLinkEpoch, "group-a", "portal-a", "assignment-a", int64(1), int64(2), int64(3), "all"}
	result, err := db.ExecContext(ctx, insertScope, scopeArgs...)
	if err != nil {
		t.Fatalf("insert valid paid preparation scope: %v", err)
	}
	scopeID, err := result.LastInsertId()
	if err != nil {
		t.Fatal(err)
	}
	var cursor int64
	if err := db.QueryRowContext(ctx, `SELECT cursor_sequence FROM local_paid_prep_scope WHERE scope_id=?`, scopeID).Scan(&cursor); err != nil || cursor != 0 {
		t.Fatalf("new scope cursor=%d, %v; want 0", cursor, err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO local_paid_prep_window(scope_id,window_id,after_sequence,through_sequence,member_count,identity_digest)
		VALUES(?,?,0,7,2,?)`, scopeID, window.ID, legacyDigest); err != nil {
		t.Fatalf("insert valid preparation window: %v", err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO local_paid_prep_member(scope_id,window_id,sequence,kind,event_id,disposition)
		VALUES(?,?,3,'event','legacy-event-a','selected_candidate')`, scopeID, window.ID); err != nil {
		t.Fatalf("insert valid preparation member: %v", err)
	}

	for _, check := range []struct {
		name  string
		index int
		value any
	}{
		{"connection length", 6, "short"}, {"epoch nul", 9, "bad\x00epoch"},
		{"network", 7, "instagram"}, {"group nul", 10, "group\x00a"},
		{"revision type", 13, "1"}, {"revision range", 13, int64(-1)}, {"selection mode", 16, "invalid"},
	} {
		args := append([]any(nil), scopeArgs...)
		args[check.index] = check.value
		if _, err := db.ExecContext(ctx, insertScope, args...); err == nil {
			t.Errorf("invalid scope %q was accepted", check.name)
		}
	}
	if _, err := db.ExecContext(ctx, insertScope, scopeArgs...); err == nil {
		t.Fatal("duplicate scope identity was accepted")
	}
	windowChecks := []struct {
		name string
		args []any
	}{
		{"nonincreasing range", []any{scopeID, window.ID, 7, 7, 2, legacyDigest}},
		{"member count", []any{scopeID, window.ID, 0, 7, 0, legacyDigest}},
		{"digest", []any{scopeID, window.ID, 0, 7, 2, "bad"}},
	}
	for _, check := range windowChecks {
		if _, err := db.ExecContext(ctx, `INSERT INTO local_paid_prep_window(scope_id,window_id,after_sequence,through_sequence,member_count,identity_digest) VALUES(?,?,?,?,?,?)`, check.args...); err == nil {
			t.Errorf("invalid preparation window %q was accepted", check.name)
		}
	}
	memberChecks := []struct {
		name                     string
		kind, event, disposition string
	}{
		{"kind", "other", "event-b", "selected_candidate"},
		{"event nul", "event", "bad\x00event", "selected_candidate"},
		{"disposition", "event", "event-b", "unknown"},
	}
	for _, check := range memberChecks {
		if _, err := db.ExecContext(ctx, `INSERT INTO local_paid_prep_member(scope_id,window_id,sequence,kind,event_id,disposition) VALUES(?,?,4,?,?,?)`, scopeID, window.ID, check.kind, check.event, check.disposition); err == nil {
			t.Errorf("invalid preparation member %q was accepted", check.name)
		}
	}
	for name, check := range map[string]struct {
		statement string
		args      []any
	}{
		"scope referenced by prep window":         {`DELETE FROM local_paid_prep_scope WHERE scope_id=?`, []any{scopeID}},
		"upload window referenced by prep window": {`DELETE FROM local_upload_window WHERE window_id=?`, []any{window.ID}},
		"prep window referenced by member":        {`DELETE FROM local_paid_prep_window WHERE scope_id=? AND window_id=?`, []any{scopeID, window.ID}},
	} {
		if _, err := db.ExecContext(ctx, check.statement, check.args...); err == nil {
			t.Errorf("delete violating %s RESTRICT was accepted", name)
		}
	}
	if _, err := db.ExecContext(ctx, `UPDATE local_paid_prep_scope SET cursor_sequence=-1 WHERE scope_id=?`, scopeID); err == nil {
		t.Fatal("negative cursor was accepted")
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	db, err = sql.Open("sqlite3", path+"?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	store, err = NewStore(ctx, db)
	if err != nil {
		t.Fatalf("reopen latest schema: %v", err)
	}
	if store.ConnectionID() != legacyConnectionID {
		t.Fatalf("connection identity changed after restart: %q", store.ConnectionID())
	}
	assertLatestSchemaPreserved(t, ctx, db, before, 1)
	var members int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM local_paid_prep_member WHERE scope_id=? AND window_id=?`, scopeID, window.ID).Scan(&members); err != nil || members != 1 {
		t.Fatalf("preparation member count after restart=%d, %v; want 1", members, err)
	}
	if err := db.QueryRowContext(ctx, `SELECT cursor_sequence FROM local_paid_prep_scope WHERE scope_id=?`, scopeID).Scan(&cursor); err != nil || cursor != 0 {
		t.Fatalf("preparation cursor after restart=%d, %v; want 0", cursor, err)
	}
}
