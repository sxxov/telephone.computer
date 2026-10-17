package localmatrix

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"

	_ "github.com/mattn/go-sqlite3"
)

// Upgrade 25 adds the setup checklist's table to a database at version 24, and
// the table refuses a row the checklist never writes.
func TestSetupChecklistUpgradeAddsTheFactTable(t *testing.T) {
	ctx := context.Background()
	db, err := sql.Open("sqlite3", filepath.Join(t.TempDir(), "setup.db")+"?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	defer func() { _ = db.Close() }()
	if _, err := NewStore(ctx, db); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `ALTER TABLE sync_chat DROP COLUMN parked_for; ALTER TABLE sync_chat DROP COLUMN history_after; ALTER TABLE sync_chat DROP COLUMN activity; DROP TABLE sync_setup_fact; UPDATE local_schema_version SET version = 24, compat = 24`); err != nil {
		t.Fatal(err)
	}
	if _, err := NewStore(ctx, db); err != nil {
		t.Fatalf("upgrade to 25: %v", err)
	}
	assertLocalSchemaVersion(t, ctx, db, 27)
	insert := func(fact, state, code string) error {
		var stored any
		if code != "" {
			stored = code
		}
		_, err := db.ExecContext(ctx, `INSERT INTO sync_setup_fact (fact, state, code, since, progressed_at)
			VALUES (?, ?, ?, 1000, 1000)`, fact, state, stored)
		return err
	}
	if err := insert("device_registered", "done", ""); err != nil {
		t.Fatalf("a done fact without a code: %v", err)
	}
	if err := insert("history_received", "working", "receiving"); err != nil {
		t.Fatalf("a working fact with a code: %v", err)
	}
	for name, rejected := range map[string]error{
		"a done fact with a code":    insert("signed_in", "done", "session_ended"),
		"a working fact without one": insert("signed_in", "working", ""),
		"a code with a capital":      insert("signed_in", "failing", "Request"),
		"an unknown fact":            insert("made_up", "done", ""),
		"an unknown state":           insert("signed_in", "stuck", "x"),
		"the same fact twice":        insert("device_registered", "done", ""),
	} {
		if rejected == nil {
			t.Errorf("%s was stored", name)
		}
	}
}
