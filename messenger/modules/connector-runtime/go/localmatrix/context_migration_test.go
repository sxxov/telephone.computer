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

func TestContextChatIndexMigrationPreservesHistoryAndSupportsFreshReopen(t *testing.T) {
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
	if err := wrapped.Child("local_schema_version", localUpgrades[:11], nil).Upgrade(ctx); err != nil {
		t.Fatalf("apply actual embedded upgrades 001-011: %v", err)
	}
	assertLocalSchemaVersion(t, ctx, db, 11)
	seedSchemaEightRows(t, ctx, db)
	before := readLegacyRows(t, ctx, db)

	if _, err := NewStore(ctx, db); err != nil {
		t.Fatalf("migrate populated schema 11 to 12: %v", err)
	}
	assertLocalSchemaVersion(t, ctx, db, 12)
	if after := readLegacyRows(t, ctx, db); after != before {
		t.Fatalf("schema 11 owner-local content changed during migration\nbefore: %+v\nafter:  %+v", before, after)
	}
	assertContextChatIndexes(t, ctx, db)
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
		t.Fatalf("reopen schema 12: %v", err)
	}
	assertLocalSchemaVersion(t, ctx, db, 12)
	if after := readLegacyRows(t, ctx, db); after != before {
		t.Fatalf("schema 12 reopen changed owner-local content\nbefore: %+v\nafter:  %+v", before, after)
	}
	assertContextChatIndexes(t, ctx, db)
}

func TestFreshContextChatIndexSchemaAndFutureVersionDenial(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "context-chat-index-fresh.db")
	db, err := sql.Open("sqlite3", path+"?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	if _, err := NewStore(ctx, db); err != nil {
		db.Close()
		t.Fatalf("create fresh schema 12: %v", err)
	}
	assertLocalSchemaVersion(t, ctx, db, 12)
	assertContextChatIndexes(t, ctx, db)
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
		t.Fatalf("reopen fresh schema 12: %v", err)
	}
	assertLocalSchemaVersion(t, ctx, db, 12)
	if _, err := db.ExecContext(ctx, `UPDATE local_schema_version SET version=13, compat=12`); err != nil {
		t.Fatal(err)
	}
	if _, err := NewStore(ctx, db); err != nil {
		t.Fatalf("forward-compatible local schema v13/compat12 was denied: %v", err)
	}
	assertLocalSchemaVersion(t, ctx, db, 13)
	var compatibility int
	if err := db.QueryRowContext(ctx, `SELECT compat FROM local_schema_version`).Scan(&compatibility); err != nil || compatibility != 12 {
		t.Fatalf("forward-compatible schema compatibility=%d, %v; want 12", compatibility, err)
	}
	if _, err := db.ExecContext(ctx, `UPDATE local_schema_version SET compat=13`); err != nil {
		t.Fatal(err)
	}
	if _, err := NewStore(ctx, db); err == nil {
		t.Fatal("unsupported future local schema v13/compat13 was accepted")
	}
	assertLocalSchemaVersion(t, ctx, db, 13)
	if err := db.QueryRowContext(ctx, `SELECT compat FROM local_schema_version`).Scan(&compatibility); err != nil || compatibility != 13 {
		t.Fatalf("unsupported schema compatibility=%d, %v; want 13", compatibility, err)
	}
}

func assertLocalSchemaVersion(t *testing.T, ctx context.Context, db *sql.DB, want int) {
	t.Helper()
	var version int
	if err := db.QueryRowContext(ctx, `SELECT version FROM local_schema_version`).Scan(&version); err != nil || version != want {
		t.Fatalf("local schema version=%d, %v; want %d", version, err, want)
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
		{"event before", contextEventSQL("local_event INDEXED BY local_event_chat_sequence", neighborsBefore), append(append([]any(nil), chatArgs...), int64(3), int64(9), 17), []string{"local_event_chat_sequence", "sqlite_autoindex_local_message_removal_2"}, true},
		{"event after", contextEventSQL("local_event INDEXED BY local_event_chat_sequence", neighborsAfter), append(append([]any(nil), chatArgs...), int64(3), int64(9), 17), []string{"local_event_chat_sequence", "sqlite_autoindex_local_message_removal_2"}, true},
		{"removal before", `SELECT ` + contextRemovalColumns + ` FROM local_message_removal INDEXED BY local_message_removal_chat_sequence WHERE ` + neighborsBefore, append(append([]any(nil), chatArgs...), int64(3), int64(9), 17), []string{"local_message_removal_chat_sequence"}, true},
		{"removal after", `SELECT ` + contextRemovalColumns + ` FROM local_message_removal INDEXED BY local_message_removal_chat_sequence WHERE ` + neighborsAfter, append(append([]any(nil), chatArgs...), int64(3), int64(9), 17), []string{"local_message_removal_chat_sequence"}, true},
		{"event source identity", contextEventSQL("local_event", contextChatPredicate+` AND message_id=? AND part_id=? AND revision_id=?`), pointArgs, []string{"sqlite_autoindex_local_event_2", "sqlite_autoindex_local_message_removal_2"}, false},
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
