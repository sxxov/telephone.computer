package localmatrix

import (
	"context"
	"database/sql"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	_ "github.com/mattn/go-sqlite3"
)

// Upgrade 23 gives the sync queue a 'remember' kind (M13). The rows P3-18
// stored as window rows with a "remember:" key move to it, and nothing else
// about a row changes.
func TestSyncRememberUpgradeMovesRememberItemsToTheirOwnKind(t *testing.T) {
	ctx := context.Background()
	db, err := sql.Open("sqlite3", filepath.Join(t.TempDir(), "sync-remember.db")+"?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	defer func() { _ = db.Close() }()
	if _, err := NewStore(ctx, db); err != nil {
		t.Fatal(err)
	}
	// Put the database back as upgrade 22 left it: the queue with four kinds, at version 22.
	if _, err := db.ExecContext(ctx, `DROP TABLE sync_queue;
		CREATE TABLE sync_queue (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			kind TEXT NOT NULL CHECK (kind IN ('window', 'history_run', 'edit', 'delete')),
			chat_key TEXT NOT NULL CHECK (length(chat_key) = 64 AND chat_key NOT GLOB '*[^0-9a-f]*'),
			idempotency_key TEXT NOT NULL UNIQUE CHECK (length(idempotency_key) BETWEEN 1 AND 160),
			state TEXT NOT NULL CHECK (state IN ('queued', 'done', 'failed')),
			attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
			next_attempt_at INTEGER NOT NULL CHECK (next_attempt_at >= 0),
			payload TEXT NOT NULL CHECK (json_valid(payload) AND length(CAST(payload AS BLOB)) <= 1048576)
		);
		CREATE INDEX sync_queue_due ON sync_queue(state, next_attempt_at, id);
		CREATE INDEX sync_queue_chat ON sync_queue(chat_key, state, id);
		DROP INDEX local_send_source_message;
		ALTER TABLE local_send_outbox DROP COLUMN source_message_id;
		ALTER TABLE sync_chat DROP COLUMN parked_for;
		ALTER TABLE sync_chat DROP COLUMN history_after;
		ALTER TABLE sync_chat DROP COLUMN activity;
		DROP TABLE sync_setup_fact;
		UPDATE local_schema_version SET version = 22, compat = 22`); err != nil {
		t.Fatal(err)
	}
	assertLocalSchemaVersion(t, ctx, db, 22)
	chat := strings.Repeat("a", 64)
	if _, err := db.ExecContext(ctx, `INSERT INTO sync_queue(kind, chat_key, idempotency_key, state, attempts, next_attempt_at, payload) VALUES
		('window', ?1, 'window:live', 'queued', 2, 1000, '{"live":1}'),
		('window', ?1, 'remember:req-1', 'queued', 0, 2000, '{"request":"req-1"}'),
		('window', ?1, 'remember:req-2', 'done', 1, 3000, '{"request":"req-2"}'),
		('history_run', ?1, 'history:run', 'failed', 5, 4000, '{}'),
		('edit', ?1, 'edit:one', 'queued', 0, 5000, '{}'),
		('delete', ?1, 'remember-not-a-prefix', 'queued', 0, 6000, '{}')`, chat); err != nil {
		t.Fatal(err)
	}
	// A row that was deleted left its id behind: AUTOINCREMENT must keep counting past it.
	if _, err := db.ExecContext(ctx, `INSERT INTO sync_queue(id, kind, chat_key, idempotency_key, state, next_attempt_at, payload)
		VALUES (50, 'edit', ?, 'edit:gone', 'done', 0, '{}'); DELETE FROM sync_queue WHERE id = 50`, chat); err != nil {
		t.Fatal(err)
	}

	if _, err := NewStore(ctx, db); err != nil {
		t.Fatalf("upgrade to 23: %v", err)
	}
	assertLocalSchemaVersion(t, ctx, db, 27)
	rows, err := db.QueryContext(ctx, `SELECT id, kind, idempotency_key, state, attempts, next_attempt_at, payload FROM sync_queue ORDER BY id`)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for rows.Next() {
		var id, attempts, due int64
		var kind, key, state, payload string
		if err := rows.Scan(&id, &kind, &key, &state, &attempts, &due, &payload); err != nil {
			t.Fatal(err)
		}
		got = append(got, strings.Join([]string{kind, key, state, strconv.FormatInt(attempts, 10), strconv.FormatInt(due, 10), payload}, "|"))
	}
	if err := rows.Close(); err != nil {
		t.Fatal(err)
	}
	want := []string{
		"window|window:live|queued|2|1000|{\"live\":1}",
		"remember|remember:req-1|queued|0|2000|{\"request\":\"req-1\"}",
		"remember|remember:req-2|done|1|3000|{\"request\":\"req-2\"}",
		"history_run|history:run|failed|5|4000|{}",
		"edit|edit:one|queued|0|5000|{}",
		"delete|remember-not-a-prefix|queued|0|6000|{}",
	}
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Fatalf("rows after the upgrade:\n%s\nwant:\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO sync_queue(kind, chat_key, idempotency_key, state, next_attempt_at, payload)
		VALUES ('remember', ?, 'remember:new', 'queued', 0, '{}')`, chat); err != nil {
		t.Fatalf("a remember item was refused: %v", err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO sync_queue(kind, chat_key, idempotency_key, state, next_attempt_at, payload)
		VALUES ('other', ?, 'other:new', 'queued', 0, '{}')`, chat); err == nil {
		t.Fatal("an unknown kind was accepted")
	}
	var id int64
	if err := db.QueryRowContext(ctx, `SELECT id FROM sync_queue WHERE idempotency_key = 'remember:new'`).Scan(&id); err != nil || id <= 50 {
		t.Fatalf("the next id was %d, %v; want one past the deleted row's", id, err)
	}
	var indexes, leftovers int
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM sqlite_master WHERE type = 'index' AND name IN ('sync_queue_due', 'sync_queue_chat')`).Scan(&indexes); err != nil || indexes != 2 {
		t.Fatalf("queue indexes = %d, %v; want both", indexes, err)
	}
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM sqlite_master WHERE name LIKE 'sync_queue_old%'`).Scan(&leftovers); err != nil || leftovers != 0 {
		t.Fatalf("the old queue table was left behind: %d, %v", leftovers, err)
	}
}
