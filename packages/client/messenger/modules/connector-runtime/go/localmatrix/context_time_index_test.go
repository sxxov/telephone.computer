package localmatrix

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/mattn/go-sqlite3"
	"go.mau.fi/util/dbutil"
)

func TestContextTimeIndexTracksWritesReplaysAndRemovals(t *testing.T) {
	fixture := newContextFixture(t)
	message := contextInbound("owner", "time-index-chat", "indexed", "", "0")
	message.SourceTime = time.Date(2026, 10, 2, 3, 4, 5, 123_456_789, time.FixedZone("offset", 2*60*60))
	messageID := saveContextMessage(t, fixture, message)
	sequence := contextSequence(t, fixture, messageID)
	wantKey := message.SourceTime.UTC().Format("2006-01-02T15:04:05.000000000Z")
	assertContextTimeIndexRow(t, fixture.ctx, fixture.db, sequence, "whatsapp", "owner", "time-index-chat", "owner", wantKey, 1)

	if replayID := saveContextMessage(t, fixture, message); replayID != messageID {
		t.Fatalf("exact replay event ID=%q, want %q", replayID, messageID)
	}
	assertContextTimeIndexCount(t, fixture.ctx, fixture.db, 1)

	// A replay must verify the derived row instead of taking an early success path.
	wrongKey := "2000-01-01T00:00:00.000000000Z"
	if _, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_context_time_index SET source_time_order=? WHERE sequence=?`, wrongKey, sequence); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.store.SaveInbound(fixture.ctx, message); err == nil {
		t.Fatal("replay accepted a conflicting source-time index row")
	}
	if _, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_context_time_index SET source_time_order=? WHERE sequence=?`, wantKey, sequence); err != nil {
		t.Fatal(err)
	}

	removal := InboundRemoval{
		Network: "whatsapp", AccountID: "owner", PortalID: "time-index-chat", ReceiverID: "owner",
		MessageID: "indexed", PartID: "", MappedEventID: messageID,
	}
	if _, err := fixture.store.SaveRemoval(fixture.ctx, removal); err != nil {
		t.Fatal(err)
	}
	assertContextTimeIndexCount(t, fixture.ctx, fixture.db, 0)
	if _, err := fixture.store.SaveRemoval(fixture.ctx, removal); err != nil {
		t.Fatalf("exact removal replay: %v", err)
	}
	assertContextTimeIndexCount(t, fixture.ctx, fixture.db, 0)
}

func TestContextTimeIndexWriteAndRemovalChangesAreAtomic(t *testing.T) {
	fixture := newContextFixture(t)
	if _, err := fixture.db.ExecContext(fixture.ctx, `CREATE TRIGGER reject_time_index_insert BEFORE INSERT ON local_context_time_index BEGIN SELECT RAISE(ABORT,'test insert rejection'); END`); err != nil {
		t.Fatal(err)
	}
	message := contextInbound("owner", "atomic-time-index-chat", "atomic-write", "", "0")
	if _, err := fixture.store.SaveInbound(fixture.ctx, message); err == nil {
		t.Fatal("event write succeeded after derived index insert failed")
	}
	var events int
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT COUNT(*) FROM local_event WHERE message_id='atomic-write'`).Scan(&events); err != nil || events != 0 {
		t.Fatalf("failed event transaction left %d event rows, err=%v", events, err)
	}
	assertContextTimeIndexCount(t, fixture.ctx, fixture.db, 0)
	if _, err := fixture.db.ExecContext(fixture.ctx, `DROP TRIGGER reject_time_index_insert`); err != nil {
		t.Fatal(err)
	}
	eventID := saveContextMessage(t, fixture, message)
	sequence := contextSequence(t, fixture, eventID)
	var text string
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT text FROM local_event WHERE sequence=?`, sequence).Scan(&text); err != nil || text != message.Text {
		t.Fatalf("saved source event text=%q err=%v", text, err)
	}
	assertContextTimeIndexCount(t, fixture.ctx, fixture.db, 1)

	if _, err := fixture.db.ExecContext(fixture.ctx, `CREATE TRIGGER reject_time_index_delete BEFORE DELETE ON local_context_time_index BEGIN SELECT RAISE(ABORT,'test delete rejection'); END`); err != nil {
		t.Fatal(err)
	}
	removal := InboundRemoval{Network: "whatsapp", AccountID: "owner", PortalID: "atomic-time-index-chat", ReceiverID: "owner",
		MessageID: "atomic-write", MappedEventID: eventID}
	if _, err := fixture.store.SaveRemoval(fixture.ctx, removal); err == nil {
		t.Fatal("message removal succeeded after derived index delete failed")
	}
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT text FROM local_event WHERE sequence=?`, sequence).Scan(&text); err != nil || text != message.Text {
		t.Fatalf("failed removal changed source text=%q err=%v", text, err)
	}
	var removals int
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT COUNT(*) FROM local_message_removal WHERE message_id='atomic-write'`).Scan(&removals); err != nil || removals != 0 {
		t.Fatalf("failed removal left %d tombstones, err=%v", removals, err)
	}
	if _, err := fixture.db.ExecContext(fixture.ctx, `DROP TRIGGER reject_time_index_delete`); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.store.SaveRemoval(fixture.ctx, removal); err != nil {
		t.Fatal(err)
	}
	assertContextTimeIndexCount(t, fixture.ctx, fixture.db, 0)
	var indexRows int
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT COUNT(*) FROM local_context_time_index`).Scan(&indexRows); err != nil || indexRows != 0 {
		t.Fatalf("removed event has %d index rows, err=%v", indexRows, err)
	}
}

func TestContextTimeIndexBackfillIsBoundedCancelableAndRestartable(t *testing.T) {
	const rowCount = 1001
	path := filepath.Join(t.TempDir(), "context-time-index-backfill.db")
	db, store := newSchema12ContextTimeIndexStore(t, path, rowCount)
	target := int64(3 + rowCount)
	assertContextTimeProgress(t, context.Background(), db, target, 0)
	complete, err := store.contextTimeIndexBatch(context.Background())
	if err != nil || complete {
		t.Fatalf("run one deterministic bounded backfill batch: complete=%v err=%v", complete, err)
	}
	assertContextTimeProgress(t, context.Background(), db, target, 103)
	assertContextTimeIndexCount(t, context.Background(), db, 100)

	runCtx, cancel := context.WithCancel(context.Background())
	if err := store.StartContextTimeIndex(runCtx); err != nil {
		cancel()
		t.Fatalf("start cancelable time-index backfill: %v", err)
	}
	runnerClosed := false
	t.Cleanup(func() {
		cancel()
		if !runnerClosed {
			store.CloseContextTimeIndex()
		}
	})
	// Stop after the first known bounded commit; Close must drain any transaction
	// that started before cancellation before the DB is closed and reopened.
	cancel()
	if err := store.CloseContextTimeIndex(); err != nil {
		t.Fatalf("drain canceled time-index runner: %v", err)
	}
	runnerClosed = true
	partialCursor := readContextTimeIndexCursor(t, context.Background(), db)
	var partialRows int
	if err := db.QueryRowContext(context.Background(), `SELECT COUNT(*) FROM local_context_time_index`).Scan(&partialRows); err != nil {
		t.Fatal(err)
	}
	if partialCursor >= target || partialRows < 100 || partialRows > 200 {
		t.Fatalf("canceled backfill cursor=%d index rows=%d; want incomplete coverage after one or two bounded batches", partialCursor, partialRows)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	db, err = sql.Open("sqlite3", path+"?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	store, err = NewStore(context.Background(), db)
	if err != nil {
		db.Close()
		t.Fatalf("reopen populated v13 store: %v", err)
	}
	if err := store.StartContextTimeIndex(context.Background()); err != nil {
		db.Close()
		t.Fatalf("restart completed time-index runner: %v", err)
	}
	reopenedRunnerClosed := false
	t.Cleanup(func() {
		if !reopenedRunnerClosed {
			store.CloseContextTimeIndex()
		}
	})
	waitForContextTimeIndexCursor(t, db, target)
	if err := store.CloseContextTimeIndex(); err != nil {
		t.Fatalf("close completed time-index runner: %v", err)
	}
	reopenedRunnerClosed = true
	assertContextTimeIndexCount(t, context.Background(), db, rowCount)
	var invalidRows int
	if err := db.QueryRowContext(context.Background(), `SELECT COUNT(*) FROM local_context_time_index WHERE valid!=1 OR source_time_order IS NULL`).Scan(&invalidRows); err != nil || invalidRows != 0 {
		t.Fatalf("backfill invalid rows=%d err=%v; want 0", invalidRows, err)
	}
	assertContextTimeProgress(t, context.Background(), db, target, target)
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
}

func TestContextTimeIndexProgressReadPreservesSQLiteCancellation(t *testing.T) {
	path := filepath.Join(t.TempDir(), "context-time-index-progress-cancel.db")
	seedDB, _ := newSchema12ContextTimeIndexStore(t, path, 1)
	if err := seedDB.Close(); err != nil {
		t.Fatal(err)
	}

	entered := make(chan struct{}, 1)
	release := make(chan struct{})
	var releaseOnce sync.Once
	driverName := fmt.Sprintf("sqlite3_context_time_progress_cancel_%d", time.Now().UnixNano())
	sql.Register(driverName, &sqlite3.SQLiteDriver{ConnectHook: func(conn *sqlite3.SQLiteConn) error {
		return conn.RegisterFunc("wait_for_progress_cancel", func(value int64) int64 {
			entered <- struct{}{}
			<-release
			return value
		}, true)
	}})
	db, err := sql.Open(driverName, path+"?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() {
		releaseOnce.Do(func() { close(release) })
		_ = db.Close()
	})
	store, err := NewStore(context.Background(), db)
	if err != nil {
		t.Fatalf("reopen indexed store with cancellation-aware SQLite driver: %v", err)
	}
	if _, err := db.ExecContext(context.Background(), `DROP TABLE local_context_time_index_progress;
		CREATE VIEW local_context_time_index_progress AS
		SELECT 1 AS id, wait_for_progress_cancel(4) AS target_sequence, 0 AS cursor_sequence`); err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	result := make(chan error, 1)
	go func() {
		_, err := store.contextTimeIndexBatch(ctx)
		result <- err
	}()
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("SQLite progress read did not enter its blocking scalar function")
	}
	cancel()
	releaseOnce.Do(func() { close(release) })
	select {
	case err := <-result:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("canceled SQLite progress read error=%v, want context.Canceled", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("canceled SQLite progress read did not settle")
	}
}

func TestContextTimeIndexBadTimestampMarkerAndUnsafeScopeHalt(t *testing.T) {
	t.Run("bad timestamp has exact-scope invalid marker", func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "context-time-index-bad-time.db")
		db, store := newSchema12ContextTimeIndexStore(t, path, 0)
		_, err := db.ExecContext(context.Background(), `INSERT INTO local_event
			(event_id,network,account_id,portal_id,receiver_id,message_id,part_id,revision_id,sender_id,source_time,text,reply_to_id,media_handle)
			VALUES('bad-time','whatsapp','owner','chat','owner','bad-time','','0','peer','not-a-timestamp','','','')`)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := db.ExecContext(context.Background(), `UPDATE local_context_time_index_progress SET target_sequence=4 WHERE id=1`); err != nil {
			t.Fatal(err)
		}
		if err := store.StartContextTimeIndex(context.Background()); err != nil {
			t.Fatal(err)
		}
		runnerClosed := false
		t.Cleanup(func() {
			if !runnerClosed {
				store.CloseContextTimeIndex()
			}
		})
		waitForContextTimeIndexCursor(t, db, 4)
		if err := store.CloseContextTimeIndex(); err != nil {
			t.Fatalf("close runner after invalid-time marker: %v", err)
		}
		runnerClosed = true
		var got struct {
			Network, Account, Portal, Receiver string
			Key                                sql.NullString
			Valid                              int
		}
		if err := db.QueryRowContext(context.Background(), `SELECT network,account_id,portal_id,receiver_id,source_time_order,valid FROM local_context_time_index WHERE sequence=4`).Scan(
			&got.Network, &got.Account, &got.Portal, &got.Receiver, &got.Key, &got.Valid); err != nil {
			t.Fatal(err)
		}
		if got.Network != "whatsapp" || got.Account != "owner" || got.Portal != "chat" || got.Receiver != "owner" || got.Key.Valid || got.Valid != 0 {
			t.Fatalf("invalid-time index marker=%+v", got)
		}
		_ = db.Close()
	})

	t.Run("unsafe scope halts without guessing", func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "context-time-index-bad-scope.db")
		db, store := newSchema12ContextTimeIndexStore(t, path, 1)
		if _, err := db.ExecContext(context.Background(), `UPDATE local_event SET account_id=? WHERE sequence=?`, string(make([]byte, 257)), int64(4)); err != nil {
			t.Fatal(err)
		}
		if err := store.StartContextTimeIndex(context.Background()); err != nil {
			t.Fatal(err)
		}
		runnerClosed := false
		t.Cleanup(func() {
			if !runnerClosed {
				store.CloseContextTimeIndex()
			}
		})
		deadline := time.NewTimer(100 * time.Millisecond)
		defer deadline.Stop()
		<-deadline.C
		if err := store.CloseContextTimeIndex(); err == nil {
			t.Fatal("unsafe scope did not halt the backfill with an error")
		}
		runnerClosed = true
		cursor := readContextTimeIndexCursor(t, context.Background(), db)
		if cursor >= 4 {
			t.Fatalf("runner passed an unsafe scope at cursor %d", cursor)
		}
		var unsafeRows int
		if err := db.QueryRowContext(context.Background(), `SELECT COUNT(*) FROM local_context_time_index WHERE length(CAST(account_id AS BLOB))>256`).Scan(&unsafeRows); err != nil || unsafeRows != 0 {
			t.Fatalf("unsafe scope materialized in time index: rows=%d err=%v", unsafeRows, err)
		}
		_ = db.Close()
	})
}

func newSchema12ContextTimeIndexStore(t *testing.T, path string, historicalRows int) (*sql.DB, *Store) {
	t.Helper()
	ctx := context.Background()
	db, err := sql.Open("sqlite3", path+"?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	createNativeBaseForUpgradeTest(t, ctx, db)
	wrapper, err := dbutil.NewWithDB(db, "sqlite3")
	if err != nil {
		t.Fatal(err)
	}
	if err := wrapper.Child("local_schema_version", localUpgrades[:12], nil).Upgrade(ctx); err != nil {
		t.Fatalf("create pre-013 schema: %v", err)
	}
	if _, err := db.ExecContext(ctx, `DELETE FROM local_event`); err != nil {
		t.Fatal(err)
	}
	for row := 0; row < historicalRows; row++ {
		sequence := int64(4 + row)
		sourceTime := time.Date(2026, 10, 2, 0, 0, row, 123_000_000, time.UTC).Format(time.RFC3339Nano)
		_, err := db.ExecContext(ctx, `INSERT INTO local_event
			(sequence,event_id,network,account_id,portal_id,receiver_id,message_id,part_id,revision_id,sender_id,source_time,text,reply_to_id,media_handle)
			VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, sequence, fmt.Sprintf("old-event-%04d", row), "whatsapp", "owner", "chat", "owner",
			fmt.Sprintf("old-message-%04d", row), "", "0", "peer", sourceTime, "", "", "")
		if err != nil {
			t.Fatal(err)
		}
	}
	store, err := NewStore(ctx, db)
	if err != nil {
		db.Close()
		t.Fatalf("upgrade fixture to schema 13: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	return db, store
}

func assertContextTimeIndexRow(t *testing.T, ctx context.Context, db *sql.DB, sequence int64, network, account, portal, receiver, sourceTimeOrder string, valid int) {
	t.Helper()
	var got struct {
		Network, Account, Portal, Receiver string
		SourceTimeOrder                    sql.NullString
		Valid                              int
	}
	if err := db.QueryRowContext(ctx, `SELECT network,account_id,portal_id,receiver_id,source_time_order,valid FROM local_context_time_index WHERE sequence=?`, sequence).Scan(
		&got.Network, &got.Account, &got.Portal, &got.Receiver, &got.SourceTimeOrder, &got.Valid); err != nil {
		t.Fatal(err)
	}
	if got.Network != network || got.Account != account || got.Portal != portal || got.Receiver != receiver ||
		!got.SourceTimeOrder.Valid || got.SourceTimeOrder.String != sourceTimeOrder || got.Valid != valid {
		t.Fatalf("context time index row=%+v; want scope=(%q,%q,%q,%q), time=%q, valid=%d", got, network, account, portal, receiver, sourceTimeOrder, valid)
	}
}

func assertContextTimeIndexCount(t *testing.T, ctx context.Context, db *sql.DB, want int) {
	t.Helper()
	var count int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM local_context_time_index`).Scan(&count); err != nil || count != want {
		t.Fatalf("context time index rows=%d err=%v; want %d", count, err, want)
	}
}

func assertContextTimeProgress(t *testing.T, ctx context.Context, db *sql.DB, target, cursor int64) {
	t.Helper()
	var gotTarget, gotCursor int64
	if err := db.QueryRowContext(ctx, `SELECT target_sequence,cursor_sequence FROM local_context_time_index_progress WHERE id=1`).Scan(&gotTarget, &gotCursor); err != nil || gotTarget != target || gotCursor != cursor {
		t.Fatalf("time-index progress target=%d cursor=%d err=%v; want target=%d cursor=%d", gotTarget, gotCursor, err, target, cursor)
	}
}

func readContextTimeIndexCursor(t *testing.T, ctx context.Context, db *sql.DB) int64 {
	t.Helper()
	var cursor int64
	if err := db.QueryRowContext(ctx, `SELECT cursor_sequence FROM local_context_time_index_progress WHERE id=1`).Scan(&cursor); err != nil {
		t.Fatal(err)
	}
	return cursor
}

func waitForContextTimeIndexCursor(t *testing.T, db *sql.DB, want int64) {
	t.Helper()
	deadline := time.NewTimer(5 * time.Second)
	defer deadline.Stop()
	ticker := time.NewTicker(time.Millisecond)
	defer ticker.Stop()
	for {
		if got := readContextTimeIndexCursor(t, context.Background(), db); got == want {
			return
		}
		select {
		case <-deadline.C:
			t.Fatalf("time-index runner did not reach cursor %d", want)
		case <-ticker.C:
		}
	}
}
