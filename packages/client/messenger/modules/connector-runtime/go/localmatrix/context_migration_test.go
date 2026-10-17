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

func TestContextTimeIndexMigrationPreservesHistoryAndSupportsReopen(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "context-chat-index.db")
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
	if err := wrapped.Child("local_schema_version", localUpgrades[:12], nil).Upgrade(ctx); err != nil {
		t.Fatalf("apply actual embedded upgrades 001-012: %v", err)
	}
	assertLocalSchemaVersion(t, ctx, db, 12)
	seedSchemaEightRows(t, ctx, db)
	before := readLegacyRows(t, ctx, db)

	if _, err := NewStore(ctx, db); err != nil {
		t.Fatalf("migrate populated schema 12 to 18: %v", err)
	}
	assertLocalSchemaVersion(t, ctx, db, 26)
	assertLocalSchemaCompatibility(t, ctx, db, 26)
	if after := readLegacyRows(t, ctx, db); after != before {
		t.Fatalf("schema 12 owner-local content changed during migration\nbefore: %+v\nafter:  %+v", before, after)
	}
	assertContextChatIndexes(t, ctx, db)
	assertContextTimeIndexSchema(t, ctx, db, maxLocalEventSequence(t, ctx, db))
	assertContextQueryPlans(t, ctx, db)

	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	db, err = sql.Open("sqlite3", path+"?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	if _, err := NewStore(ctx, db); err != nil {
		t.Fatalf("reopen schema 18: %v", err)
	}
	assertLocalSchemaVersion(t, ctx, db, 26)
	assertLocalSchemaCompatibility(t, ctx, db, 26)
	if after := readLegacyRows(t, ctx, db); after != before {
		t.Fatalf("schema 18 reopen changed owner-local content\nbefore: %+v\nafter:  %+v", before, after)
	}
	assertContextChatIndexes(t, ctx, db)
	assertContextTimeIndexSchema(t, ctx, db, maxLocalEventSequence(t, ctx, db))
}

func TestFreshContextTimeIndexSchemaAndCompatibility(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "context-chat-index-fresh.db")
	db, err := sql.Open("sqlite3", path+"?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	store, err := NewStore(ctx, db)
	if err != nil {
		db.Close()
		t.Fatalf("create fresh schema 18: %v", err)
	}
	assertLocalSchemaVersion(t, ctx, db, 26)
	assertLocalSchemaCompatibility(t, ctx, db, 26)
	assertContextChatIndexes(t, ctx, db)
	assertContextTimeIndexSchema(t, ctx, db, 0)
	message := contextInbound("owner", "compat-chat", "compat-source", "", "0")
	eventID := saveContextMessage(t, contextFixture{ctx: ctx, db: db, store: store}, message)
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	db, err = sql.Open("sqlite3", path+"?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close() }()
	db.SetMaxOpenConns(1)
	if _, err := NewStore(ctx, db); err != nil {
		t.Fatalf("reopen fresh schema 18: %v", err)
	}
	assertLocalSchemaVersion(t, ctx, db, 26)
	assertLocalSchemaCompatibility(t, ctx, db, 26)
	oldBinary, err := dbutil.NewWithDB(db, "sqlite3")
	if err != nil {
		t.Fatal(err)
	}
	if err := oldBinary.Child("local_schema_version", localUpgrades[:22], nil).Upgrade(ctx); err == nil {
		t.Fatal("schema 22 binary accepted schema 26/compat26")
	}
	assertLocalSchemaVersion(t, ctx, db, 26)
	assertLocalSchemaCompatibility(t, ctx, db, 26)
	if _, err := db.ExecContext(ctx, `UPDATE local_schema_version SET version=27,compat=26`); err != nil {
		t.Fatal(err)
	}
	if _, err := NewStore(ctx, db); err != nil {
		t.Fatalf("forward-compatible local schema v27/compat26 was denied: %v", err)
	}
	assertLocalSchemaVersion(t, ctx, db, 27)
	var compatibility int
	if err := db.QueryRowContext(ctx, `SELECT compat FROM local_schema_version`).Scan(&compatibility); err != nil || compatibility != 26 {
		t.Fatalf("forward-compatible schema compatibility=%d, %v; want 26", compatibility, err)
	}
	if _, err := db.ExecContext(ctx, `UPDATE local_schema_version SET compat=27`); err != nil {
		t.Fatal(err)
	}
	if _, err := NewStore(ctx, db); err == nil {
		t.Fatal("unsupported future local schema v27/compat27 was accepted")
	}
	assertLocalSchemaVersion(t, ctx, db, 27)
	if err := db.QueryRowContext(ctx, `SELECT compat FROM local_schema_version`).Scan(&compatibility); err != nil || compatibility != 27 {
		t.Fatalf("unsupported schema compatibility=%d, %v; want 27", compatibility, err)
	}
	var preservedEvent string
	if err := db.QueryRowContext(ctx, `SELECT event_id FROM local_event WHERE message_id='compat-source'`).Scan(&preservedEvent); err != nil || preservedEvent != eventID {
		t.Fatalf("refusing incompatible future schema changed local event %q err=%v", preservedEvent, err)
	}
	assertContextTimeIndexCount(t, ctx, db, 1)
}

func dropSendStatusForLegacyFixture(t *testing.T, ctx context.Context, db *sql.DB) {
	t.Helper()
	assertLocalSchemaVersion(t, ctx, db, 26)
	assertLocalSchemaCompatibility(t, ctx, db, 26)
	if _, err := db.ExecContext(ctx, `DROP TABLE sync_setup_fact`); err != nil {
		t.Fatalf("remove schema 25 setup checklist from historical fixture: %v", err)
	}
	if _, err := db.ExecContext(ctx, `DROP INDEX local_send_source_message;
		ALTER TABLE local_send_outbox DROP COLUMN source_message_id`); err != nil {
		t.Fatalf("remove schema 24 Meta send binding from historical fixture: %v", err)
	}
	if _, err := db.ExecContext(ctx, `ALTER TABLE local_event DROP COLUMN media_name;
		ALTER TABLE local_event DROP COLUMN media_size;
		ALTER TABLE local_event DROP COLUMN media_duration_ms`); err != nil {
		t.Fatalf("remove schema 22 media info from historical fixture: %v", err)
	}
	if _, err := db.ExecContext(ctx, `DROP INDEX local_media_source; DROP INDEX local_chat_room; DROP INDEX local_event_chat_attachment;
		ALTER TABLE local_event DROP COLUMN media_kind`); err != nil {
		t.Fatalf("remove schema 21 direct media from historical fixture: %v", err)
	}
	if _, err := db.ExecContext(ctx, `DROP TABLE sync_known_source`); err != nil {
		t.Fatalf("remove schema 20 known sources from historical fixture: %v", err)
	}
	if _, err := db.ExecContext(ctx, `DROP TABLE sync_queue; DROP TABLE sync_chat`); err != nil {
		t.Fatalf("remove schema 19 sync queue from historical fixture: %v", err)
	}
	if _, err := db.ExecContext(ctx, `DROP TABLE local_event_search; DROP TABLE local_event_search_progress`); err != nil {
		t.Fatalf("remove schema 18 message search from historical fixture: %v", err)
	}
	if _, err := db.ExecContext(ctx, `DROP TABLE local_chat`); err != nil {
		t.Fatalf("remove schema 17 read model from historical fixture: %v", err)
	}
	if _, err := db.ExecContext(ctx, `DROP TRIGGER local_send_positive_sequence;
		DROP INDEX local_send_chat_page; DROP INDEX local_send_sequence_unique;
		DROP TABLE local_send_cursor;
		ALTER TABLE local_send_outbox DROP COLUMN send_sequence;
		ALTER TABLE local_send_outbox DROP COLUMN echo_event_id;
		ALTER TABLE local_send_outbox DROP COLUMN send_link_epoch`); err != nil {
		t.Fatalf("remove schema 16 send status from historical fixture: %v", err)
	}
}

func TestContextTimeIndexFailedMigrationRollsBack(t *testing.T) {
	ctx := context.Background()
	db, err := sql.Open("sqlite3", filepath.Join(t.TempDir(), "context-time-index-failed-migration.db")+"?_foreign_keys=on")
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
	if err := wrapper.Child("local_schema_version", localUpgrades[:12], nil).Upgrade(ctx); err != nil {
		t.Fatalf("create populated pre-013 fixture: %v", err)
	}
	seedSchemaEightRows(t, ctx, db)
	before := readLegacyRows(t, ctx, db)
	if _, err := db.ExecContext(ctx, `CREATE TABLE local_context_time_index (conflict TEXT NOT NULL)`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO local_context_time_index VALUES('preserve-me')`); err != nil {
		t.Fatal(err)
	}
	if _, err := NewStore(ctx, db); err == nil {
		t.Fatal("conflicting derived time-index table did not stop schema migration")
	}
	assertLocalSchemaVersion(t, ctx, db, 12)
	if after := readLegacyRows(t, ctx, db); after != before {
		t.Fatalf("failed schema migration changed owner-local rows\nbefore: %+v\nafter:  %+v", before, after)
	}
	var marker string
	if err := db.QueryRowContext(ctx, `SELECT conflict FROM local_context_time_index`).Scan(&marker); err != nil || marker != "preserve-me" {
		t.Fatalf("preexisting conflicting table changed: marker=%q err=%v", marker, err)
	}
	var progressTables int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='local_context_time_index_progress'`).Scan(&progressTables); err != nil || progressTables != 0 {
		t.Fatalf("failed migration left progress table behind: count=%d err=%v", progressTables, err)
	}
}

func maxLocalEventSequence(t *testing.T, ctx context.Context, db *sql.DB) int64 {
	t.Helper()
	var sequence int64
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(sequence),0) FROM local_event`).Scan(&sequence); err != nil {
		t.Fatal(err)
	}
	return sequence
}

func dropContextTimeIndexForLegacyFixture(t *testing.T, ctx context.Context, db *sql.DB) {
	t.Helper()
	if _, err := db.ExecContext(ctx, `DROP TABLE local_context_time_index_progress; DROP TABLE local_context_time_index`); err != nil {
		t.Fatalf("remove schema 13 derived index before legacy downgrade: %v", err)
	}
}

func assertLocalSchemaVersion(t *testing.T, ctx context.Context, db *sql.DB, want int) {
	t.Helper()
	var version int
	if err := db.QueryRowContext(ctx, `SELECT version FROM local_schema_version`).Scan(&version); err != nil || version != want {
		t.Fatalf("local schema version=%d, %v; want %d", version, err, want)
	}
}

func assertLocalSchemaCompatibility(t *testing.T, ctx context.Context, db *sql.DB, want int) {
	t.Helper()
	var compatibility int
	if err := db.QueryRowContext(ctx, `SELECT compat FROM local_schema_version`).Scan(&compatibility); err != nil || compatibility != want {
		t.Fatalf("local schema compatibility=%d, %v; want %d", compatibility, err, want)
	}
}

func assertContextTimeIndexSchema(t *testing.T, ctx context.Context, db *sql.DB, target int64) {
	t.Helper()
	var indexRows, targetSequence, cursorSequence int64
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM local_context_time_index`).Scan(&indexRows); err != nil || indexRows != 0 {
		t.Fatalf("time index rows=%d, %v; migration must not scan history", indexRows, err)
	}
	if err := db.QueryRowContext(ctx, `SELECT target_sequence,cursor_sequence FROM local_context_time_index_progress WHERE id=1`).Scan(&targetSequence, &cursorSequence); err != nil || targetSequence != target || cursorSequence != 0 {
		t.Fatalf("time index progress target=%d cursor=%d err=%v; want target=%d cursor=0", targetSequence, cursorSequence, err, target)
	}
	plan := explainContextQuery(t, ctx, db, `SELECT COALESCE(MAX(sequence),0) FROM local_event`)
	if !strings.Contains(plan, "SEARCH local_event") || strings.Contains(plan, "SCAN local_event") {
		t.Errorf("migration target query does not use an indexed endpoint read:\n%s", plan)
	}
	var definition string
	if err := db.QueryRowContext(ctx, `SELECT sql FROM sqlite_master WHERE type='index' AND name='local_context_time_chat_order'`).Scan(&definition); err != nil {
		t.Fatalf("read named context time index: %v", err)
	}
	want := "CREATE INDEX local_context_time_chat_order ON local_context_time_index(network,account_id,portal_id,receiver_id,valid,source_time_order,sequence)"
	if strings.Join(strings.Fields(definition), " ") != want {
		t.Errorf("context time index definition=%q; want %q", definition, want)
	}
}

func assertContextChatIndexes(t *testing.T, ctx context.Context, db *sql.DB) {
	t.Helper()
	want := map[string]string{
		"local_event_chat_sequence":           "CREATE INDEX local_event_chat_sequence\n    ON local_event(network, account_id, portal_id, receiver_id, sequence)",
		"local_message_removal_chat_sequence": "CREATE INDEX local_message_removal_chat_sequence\n    ON local_message_removal(network, account_id, portal_id, receiver_id, sequence)",
	}
	for name, expected := range want {
		var definition string
		if err := db.QueryRowContext(ctx, `SELECT sql FROM sqlite_master WHERE type='index' AND name=?`, name).Scan(&definition); err != nil {
			t.Fatalf("read %s definition: %v", name, err)
		}
		if strings.Join(strings.Fields(definition), " ") != strings.Join(strings.Fields(expected), " ") {
			t.Errorf("index %s definition=%q; want %q", name, definition, expected)
		}
	}
}

func assertContextQueryPlans(t *testing.T, ctx context.Context, db *sql.DB) {
	t.Helper()
	chatArgs := []any{"whatsapp", "account-a", "portal-000", "account-a"}
	pointArgs := append(append([]any(nil), chatArgs...), "message-a", "", "0")
	removalArgs := append(append([]any(nil), chatArgs...), "message-a")
	sequenceArgs := append(append([]any(nil), chatArgs...), int64(3))
	neighborsBefore := contextChatPredicate + ` AND sequence<? AND sequence<=? ORDER BY sequence DESC LIMIT ?`
	neighborsAfter := contextChatPredicate + ` AND sequence>? AND sequence<=? ORDER BY sequence ASC LIMIT ?`

	checks := []struct {
		name       string
		query      string
		args       []any
		indexes    []string
		noTempSort bool
	}{
		{"event high water", `SELECT sequence FROM local_event INDEXED BY local_event_chat_sequence WHERE ` + contextChatPredicate + ` ORDER BY sequence DESC LIMIT 1`, chatArgs, []string{"local_event_chat_sequence"}, true},
		{"removal high water", `SELECT sequence FROM local_message_removal INDEXED BY local_message_removal_chat_sequence WHERE ` + contextChatPredicate + ` ORDER BY sequence DESC LIMIT 1`, chatArgs, []string{"local_message_removal_chat_sequence"}, true},
		{"event before", contextEventSQL("local_event INDEXED BY local_event_chat_sequence", neighborsBefore, contextEventColumns), append(append([]any(nil), chatArgs...), int64(3), int64(9), 17), []string{"local_event_chat_sequence", "sqlite_autoindex_local_message_removal_2"}, true},
		{"event after", contextEventSQL("local_event INDEXED BY local_event_chat_sequence", neighborsAfter, contextEventColumns), append(append([]any(nil), chatArgs...), int64(3), int64(9), 17), []string{"local_event_chat_sequence", "sqlite_autoindex_local_message_removal_2"}, true},
		{"removal before", `SELECT ` + contextRemovalColumns + ` FROM local_message_removal INDEXED BY local_message_removal_chat_sequence WHERE ` + neighborsBefore, append(append([]any(nil), chatArgs...), int64(3), int64(9), 17), []string{"local_message_removal_chat_sequence"}, true},
		{"removal after", `SELECT ` + contextRemovalColumns + ` FROM local_message_removal INDEXED BY local_message_removal_chat_sequence WHERE ` + neighborsAfter, append(append([]any(nil), chatArgs...), int64(3), int64(9), 17), []string{"local_message_removal_chat_sequence"}, true},
		{"event source identity", contextEventSQL("local_event", contextChatPredicate+` AND message_id=? AND part_id=? AND revision_id=?`, contextEventColumns), pointArgs, []string{"sqlite_autoindex_local_event_2", "sqlite_autoindex_local_message_removal_2"}, false},
		{"removal source identity", `SELECT ` + contextRemovalColumns + ` FROM local_message_removal WHERE ` + contextChatPredicate + ` AND message_id=?`, removalArgs, []string{"sqlite_autoindex_local_message_removal_2"}, false},
		{"receiver lower ambiguity", `SELECT EXISTS(SELECT 1 FROM local_event WHERE network=? AND account_id=? AND portal_id=? AND receiver_id<? LIMIT 1)`, append(append([]any(nil), chatArgs[:3]...), "account-a"), []string{"local_event_chat_sequence"}, false},
		{"receiver upper ambiguity", `SELECT EXISTS(SELECT 1 FROM local_message_removal WHERE network=? AND account_id=? AND portal_id=? AND receiver_id>? LIMIT 1)`, append(append([]any(nil), chatArgs[:3]...), "account-a"), []string{"local_message_removal_chat_sequence"}, false},
		{"event sequence collision and cursor", `SELECT EXISTS(SELECT 1 FROM local_event WHERE ` + contextChatPredicate + ` AND sequence=?)`, sequenceArgs, []string{"INTEGER PRIMARY KEY"}, false},
		{"removal sequence collision and cursor", `SELECT EXISTS(SELECT 1 FROM local_message_removal WHERE ` + contextChatPredicate + ` AND sequence=?)`, sequenceArgs, []string{"INTEGER PRIMARY KEY"}, false},
	}
	for _, check := range checks {
		t.Run(check.name, func(t *testing.T) {
			plan := explainContextQuery(t, ctx, db, check.query, check.args...)
			for _, index := range check.indexes {
				if !strings.Contains(plan, index) {
					t.Errorf("query plan does not use %s:\n%s", index, plan)
				}
			}
			if check.noTempSort && strings.Contains(plan, "USE TEMP B-TREE") {
				t.Errorf("bounded chat query sorts through a temporary B-tree:\n%s", plan)
			}
		})
	}
}

func explainContextQuery(t *testing.T, ctx context.Context, db *sql.DB, query string, args ...any) string {
	t.Helper()
	rows, err := db.QueryContext(ctx, `EXPLAIN QUERY PLAN `+query, args...)
	if err != nil {
		t.Fatalf("explain query: %v\n%s", err, query)
	}
	defer func() { _ = rows.Close() }()
	var details []string
	for rows.Next() {
		var id, parent, unused int
		var detail string
		if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
			t.Fatal(err)
		}
		details = append(details, detail)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return strings.Join(details, "\n")
}
