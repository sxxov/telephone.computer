package localmatrix

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"go.mau.fi/util/dbutil"
)

// searchRows lists the sequences whose indexed text matches an FTS5 query.
func searchRows(t *testing.T, ctx context.Context, db *sql.DB, match string) []int64 {
	t.Helper()
	rows, err := db.QueryContext(ctx, `SELECT rowid FROM local_event_search WHERE local_event_search MATCH ? ORDER BY rowid`, match)
	if err != nil {
		t.Fatalf("search %s: %v", match, err)
	}
	found := []int64{}
	for rows.Next() {
		var sequence int64
		if err := rows.Scan(&sequence); err != nil {
			t.Fatal(errors.Join(err, rows.Close()))
		}
		found = append(found, sequence)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		t.Fatal(err)
	}
	return found
}

func chatRows(t *testing.T, ctx context.Context, db *sql.DB, accountID, portalID string) []int64 {
	t.Helper()
	return searchRows(t, ctx, db, `chat_key : "`+ChatKey("whatsapp", accountID, portalID)+`"`)
}

func assertSearchRows(t *testing.T, got []int64, want ...int64) {
	t.Helper()
	if want == nil {
		want = []int64{}
	}
	if !slices.Equal(got, want) {
		t.Fatalf("search rows %v, want %v", got, want)
	}
}

func TestSearchIndexHoldsTheCurrentTextOfEachMessagePart(t *testing.T) {
	fixture := newContextFixture(t)
	ctx, db := fixture.ctx, fixture.db
	original := contextInbound("owner", "chat", "m1", "", "0")
	original.Text = "first draft"
	originalID := saveContextMessage(t, fixture, original)
	originalSequence := contextSequence(t, fixture, originalID)
	assertSearchRows(t, searchRows(t, ctx, db, `body : "first"`), originalSequence)
	saveContextMessage(t, fixture, original)
	assertSearchRows(t, chatRows(t, ctx, db, "owner", "chat"), originalSequence)

	edit := contextInbound("owner", "chat", "m1", "", "edit:1")
	edit.Text = "second version"
	editSequence := contextSequence(t, fixture, saveContextMessage(t, fixture, edit))
	assertSearchRows(t, chatRows(t, ctx, db, "owner", "chat"), editSequence)
	assertSearchRows(t, searchRows(t, ctx, db, `body : "first"`))
	latest := contextInbound("owner", "chat", "m1", "", "edit:2")
	latest.Text = "third version"
	latestSequence := contextSequence(t, fixture, saveContextMessage(t, fixture, latest))
	assertSearchRows(t, searchRows(t, ctx, db, `body : "version"`), latestSequence)

	chinese := contextInbound("owner", "chat", "m2", "", "0")
	chinese.Text = "我们明天见面吧"
	chineseSequence := contextSequence(t, fixture, saveContextMessage(t, fixture, chinese))
	assertSearchRows(t, searchRows(t, ctx, db, `body : ("明天" AND "天见")`), chineseSequence)
	media := contextInbound("owner", "chat", "m3", "", "0")
	media.Text = ""
	saveContextMessage(t, fixture, media)
	assertSearchRows(t, chatRows(t, ctx, db, "owner", "chat"), latestSequence, chineseSequence)

	if _, err := fixture.store.SaveRemoval(ctx, InboundRemoval{Network: "whatsapp", AccountID: "owner", PortalID: "chat",
		ReceiverID: "owner", MessageID: "m1", MappedEventID: originalID}); err != nil {
		t.Fatal(err)
	}
	assertSearchRows(t, chatRows(t, ctx, db, "owner", "chat"), chineseSequence)
	assertSearchRows(t, searchRows(t, ctx, db, `body : "version"`))
	assertSearchIndexIntact(t, ctx, db)
}

func TestSearchIndexWriteIsPartOfTheMessageWrite(t *testing.T) {
	fixture := newContextFixture(t)
	// A message write that fails after its index write leaves neither.
	if _, err := fixture.db.ExecContext(fixture.ctx, `CREATE TRIGGER reject_chat BEFORE INSERT ON local_chat
		BEGIN SELECT RAISE(ABORT, 'test rejection'); END`); err != nil {
		t.Fatal(err)
	}
	message := contextInbound("owner", "chat", "rejected", "", "0")
	message.Text = "never stored"
	if _, err := fixture.store.SaveInbound(fixture.ctx, message); err == nil {
		t.Fatal("a rejected chat registration did not fail the message write")
	}
	assertSearchRows(t, searchRows(t, fixture.ctx, fixture.db, `body : "stored"`))
}

// Each message write reads only its own part; the removal deletes index rows
// by key.
func TestSearchIndexWritesSeekTheirMessage(t *testing.T) {
	fixture := newContextFixture(t)
	saveContextMessage(t, fixture, contextInbound("owner", "chat", "m1", "", "0"))
	plan := func(query string, args ...any) string {
		rows, err := fixture.db.QueryContext(fixture.ctx, "EXPLAIN QUERY PLAN "+query, args...)
		if err != nil {
			t.Fatal(err)
		}
		var details []string
		for rows.Next() {
			var id, parent, unused int
			var detail string
			if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
				t.Fatal(errors.Join(err, rows.Close()))
			}
			details = append(details, detail)
		}
		if err := errors.Join(rows.Err(), rows.Close()); err != nil {
			t.Fatal(err)
		}
		return strings.Join(details, "\n")
	}
	part := plan(partRowsSQL, "whatsapp", "owner", "chat", "owner", "m1", "")
	if !strings.Contains(part, "SEARCH local_event USING INDEX sqlite_autoindex_local_event_2 "+
		"(network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=? AND part_id=?)") {
		t.Fatalf("a message write does not seek its part:\n%s", part)
	}
	removal := plan(unindexMessageSQL, "whatsapp", "owner", "chat", "owner", "m1")
	if !strings.Contains(removal, "VIRTUAL TABLE INDEX 0:=") || !strings.Contains(removal, "sqlite_autoindex_local_event_2") {
		t.Fatalf("a removal does not delete index rows by key:\n%s", removal)
	}
}

func assertSearchIndexIntact(t *testing.T, ctx context.Context, db *sql.DB) {
	t.Helper()
	if _, err := db.ExecContext(ctx, `INSERT INTO local_event_search(local_event_search, rank) VALUES ('integrity-check', 0)`); err != nil {
		t.Fatalf("search index integrity: %v", err)
	}
}

// newSchema17SearchStore writes rows into a schema 17 database, as an app
// that had no search wrote them, then opens it with this binary.
func newSchema17SearchStore(t *testing.T, path string, rows int) (*sql.DB, *Store, int64) {
	t.Helper()
	ctx := context.Background()
	db, err := sql.Open("sqlite3", path+"?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = db.Close() })
	createNativeBaseForUpgradeTest(t, ctx, db)
	wrapper, err := dbutil.NewWithDB(db, "sqlite3")
	if err != nil {
		t.Fatal(err)
	}
	if err := wrapper.Child("local_schema_version", localUpgrades[:17], nil).Upgrade(ctx); err != nil {
		t.Fatalf("create schema 17: %v", err)
	}
	if _, err := db.ExecContext(ctx, `DELETE FROM local_event`); err != nil {
		t.Fatal(err)
	}
	insert := func(sequence int64, portal, message, revision, receiver, text string) {
		t.Helper()
		_, err := db.ExecContext(ctx, `INSERT INTO local_event
			(sequence,event_id,network,account_id,portal_id,receiver_id,message_id,part_id,revision_id,sender_id,source_time,text,reply_to_id,media_handle)
			VALUES(?,?,'whatsapp','owner',?,?,?,'',?,'peer','2026-10-02T00:00:00Z',?,'','')`,
			sequence, fmt.Sprintf("old-event-%d", sequence), portal, receiver, message, revision, text)
		if err != nil {
			t.Fatal(err)
		}
	}
	for row := range rows {
		insert(int64(row+1), "chat", fmt.Sprintf("old-%d", row), "0", "owner", fmt.Sprintf("old message %d", row))
	}
	last := int64(rows)
	insert(last+1, "other", "edited", "0", "owner", "before edit")
	insert(last+2, "other", "edited", "edit:1", "owner", "after edit")
	insert(last+3, "other", "cleared", "0", "owner", "")
	insert(last+4, "elsewhere", "foreign", "0", "someone", "foreign receiver")
	if _, err := db.ExecContext(ctx, `UPDATE local_observation_cursor SET last_sequence=?`, last+4); err != nil {
		t.Fatal(err)
	}
	store, err := NewStore(ctx, db)
	if err != nil {
		t.Fatalf("upgrade schema 17 to 18: %v", err)
	}
	return db, store, last + 4
}

func searchProgress(t *testing.T, ctx context.Context, db *sql.DB) (int64, int64) {
	t.Helper()
	var target, cursor int64
	if err := db.QueryRowContext(ctx, `SELECT target_sequence, cursor_sequence FROM local_event_search_progress WHERE id=1`).Scan(&target, &cursor); err != nil {
		t.Fatal(err)
	}
	return target, cursor
}

func TestSearchIndexBackfillsEarlierMessagesInBoundedResumableBatches(t *testing.T) {
	const rows = 250
	ctx := context.Background()
	db, store, target := newSchema17SearchStore(t, filepath.Join(t.TempDir(), "search-backfill.db"), rows)
	if gotTarget, cursor := searchProgress(t, ctx, db); gotTarget != target || cursor != 0 {
		t.Fatalf("upgrade 18 progress target=%d cursor=%d; want %d, 0", gotTarget, cursor, target)
	}
	assertSearchRows(t, searchRows(t, ctx, db, `body : "old"`))

	// A live edit of a message the backfill has not reached replaces it.
	fixture := contextFixture{ctx: ctx, db: db, store: store}
	live := contextInbound("owner", "chat", "old-200", "", "edit:1")
	live.Text = "edited live"
	liveSequence := contextSequence(t, fixture, saveContextMessage(t, fixture, live))

	complete, err := store.searchIndexBatch(ctx)
	if err != nil || complete {
		t.Fatalf("first backfill batch complete=%v err=%v", complete, err)
	}
	if _, cursor := searchProgress(t, ctx, db); cursor != searchIndexBatchRows {
		t.Fatalf("first backfill batch cursor=%d; want %d", cursor, searchIndexBatchRows)
	}
	if indexed := len(searchRows(t, ctx, db, `body : "old"`)); indexed != searchIndexBatchRows {
		t.Fatalf("first backfill batch indexed %d rows; want %d", indexed, searchIndexBatchRows)
	}

	// The store's background indexer finishes the rest.
	if err := store.StartContextTimeIndex(ctx); err != nil {
		t.Fatal(err)
	}
	waitForSearchBackfill(t, db, target)
	if err := store.CloseContextTimeIndex(); err != nil {
		t.Fatalf("close background indexer: %v", err)
	}
	if indexed := len(searchRows(t, ctx, db, `body : "old"`)); indexed != rows-1 {
		t.Fatalf("backfill indexed %d old messages; want %d (one was edited)", indexed, rows-1)
	}
	assertSearchRows(t, searchRows(t, ctx, db, `body : "edited"`), liveSequence)
	assertSearchRows(t, searchRows(t, ctx, db, `body : "before"`))
	assertSearchRows(t, searchRows(t, ctx, db, `body : "after"`), int64(rows+2))
	assertSearchRows(t, searchRows(t, ctx, db, `body : "foreign"`))
	if complete, err := store.searchIndexBatch(ctx); err != nil || !complete {
		t.Fatalf("finished backfill batch complete=%v err=%v", complete, err)
	}
	assertSearchIndexIntact(t, ctx, db)
}

func waitForSearchBackfill(t *testing.T, db *sql.DB, target int64) {
	t.Helper()
	deadline := time.NewTimer(5 * time.Second)
	defer deadline.Stop()
	ticker := time.NewTicker(time.Millisecond)
	defer ticker.Stop()
	for {
		if _, cursor := searchProgress(t, context.Background(), db); cursor == target {
			return
		}
		select {
		case <-deadline.C:
			t.Fatalf("search backfill did not reach %d", target)
		case <-ticker.C:
		}
	}
}

func TestBackfillsRunInOrderAndReportACancelAsCancelled(t *testing.T) {
	var order []string
	step := func(name string, batches int) func(context.Context) (bool, error) {
		return func(context.Context) (bool, error) {
			order = append(order, name)
			batches--
			return batches == 0, nil
		}
	}
	if err := runBackfills(context.Background(), step("time", 2), step("search", 3)); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(order, []string{"time", "time", "search", "search", "search"}) {
		t.Fatalf("backfill order %v", order)
	}

	failure := errors.New("index row conflict")
	failing := func(context.Context) (bool, error) { return false, failure }
	if err := runBackfills(context.Background(), failing); !errors.Is(err, failure) || errors.Is(err, context.Canceled) {
		t.Fatalf("a failing batch returned %v", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	interrupted := func(context.Context) (bool, error) {
		cancel()
		return false, sql.ErrTxDone
	}
	if err := runBackfills(ctx, interrupted); !errors.Is(err, context.Canceled) {
		t.Fatalf("a batch ended by a cancel returned %v", err)
	}
}
