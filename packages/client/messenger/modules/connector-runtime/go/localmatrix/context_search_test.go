package localmatrix

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/mattn/go-sqlite3"
)

func contextSearchQuery(accountID, portalID, term string, through *int64, limit int) ContextSearchQuery {
	return ContextSearchQuery{
		ContextScope: contextScope(accountID, portalID, through),
		Term:         term, MatchVersion: "literal_utf8_v1", Limit: limit,
	}
}

func contextSearchFailure(t *testing.T, result ContextResult, err error, want string) {
	t.Helper()
	if err != nil {
		if !errors.Is(err, ErrLocalContext) {
			t.Fatalf("search error=%v, want ErrLocalContext", err)
		}
		return
	}
	failure, ok := result.(ContextFailureResult)
	if !ok || failure.Status != want {
		t.Fatalf("search failure=%#v, want status %q", result, want)
	}
}

func TestReadLocalContextSearchUsesExactLiteralUTF8(t *testing.T) {
	fixture := newContextFixture(t)
	texts := []struct {
		id, text string
	}{
		{"one-han", "明天见"},
		{"two-han", "明天"},
		{"pattern", "%_"},
		{"composed", "é"},
		{"decomposed", "e\u0301"},
		{"upper", "HELLO"},
		{"lower", "hello"},
	}
	for _, item := range texts {
		message := contextInbound("owner", "literal-chat", item.id, "", "0")
		message.Text = item.text
		saveContextMessage(t, fixture, message)
	}

	for _, test := range []struct {
		term string
		want []string
	}{
		{"明", []string{"one-han", "two-han"}},
		{"明天", []string{"one-han", "two-han"}},
		{"%_", []string{"pattern"}},
		{"é", []string{"composed"}},
		{"e\u0301", []string{"decomposed"}},
		{"HELLO", []string{"upper"}},
		{"hello", []string{"lower"}},
	} {
		result, err := fixture.store.ReadLocalContext(fixture.ctx, contextSearchQuery("owner", "literal-chat", test.term, nil, 16))
		if err != nil {
			t.Fatalf("term %q: %v", test.term, err)
		}
		page, ok := result.(ContextSearchResult)
		if !ok || !page.ScanComplete || page.NextCursor != nil || len(page.Rows) != len(test.want) {
			t.Fatalf("term %q result=%#v", test.term, result)
		}
		for index, want := range test.want {
			if page.Rows[index].Message.MessageID != want || !strings.Contains(page.Rows[index].Message.Text, test.term) {
				t.Errorf("term %q row %d=%+v, want literal hit %q", test.term, index, page.Rows[index], want)
			}
		}
	}
}

func TestReadLocalContextSearchEmptyChatIsComplete(t *testing.T) {
	fixture := newContextFixture(t)
	result, err := fixture.store.ReadLocalContext(fixture.ctx, contextSearchQuery("owner", "empty-chat", "needle", nil, 16))
	if err != nil {
		t.Fatal(err)
	}
	page, ok := result.(ContextSearchResult)
	if !ok || page.ThroughSequence != 0 || len(page.Rows) != 0 || page.ScannedCandidateCount != 0 || !page.ScanComplete || page.NextCursor != nil {
		t.Fatalf("empty-chat search=%#v", result)
	}
}

func TestReadLocalContextSearchZeroHitPageAdvancesByExaminedCandidates(t *testing.T) {
	fixture := newContextFixture(t)
	sequences := make([]int64, 257)
	for index := range sequences {
		message := contextInbound("owner", "progress-chat", fmt.Sprintf("message-%03d", index), "", "0")
		message.Text = "ordinary text"
		id := saveContextMessage(t, fixture, message)
		sequences[index] = contextSequence(t, fixture, id)
	}
	first, err := fixture.store.ReadLocalContext(fixture.ctx, contextSearchQuery("owner", "progress-chat", "absent", nil, 16))
	if err != nil {
		t.Fatal(err)
	}
	page, ok := first.(ContextSearchResult)
	if !ok || len(page.Rows) != 0 || page.ScanComplete || page.ScannedCandidateCount != 256 || page.NextCursor == nil || page.NextCursor.LastSequence != sequences[255] {
		t.Fatalf("first zero-hit page=%#v", first)
	}
	continuation := contextSearchQuery("owner", "progress-chat", "absent", &page.ThroughSequence, 16)
	continuation.Cursor = page.NextCursor
	second, err := fixture.store.ReadLocalContext(fixture.ctx, continuation)
	if err != nil {
		t.Fatal(err)
	}
	last, ok := second.(ContextSearchResult)
	if !ok || len(last.Rows) != 0 || !last.ScanComplete || last.ScannedCandidateCount != 1 || last.NextCursor != nil {
		t.Fatalf("final zero-hit page=%#v", second)
	}
}

func TestReadLocalContextSearchLimitLeavesNextCandidateUnconsumed(t *testing.T) {
	fixture := newContextFixture(t)
	sequences := make([]int64, 3)
	for index := range sequences {
		message := contextInbound("owner", "limit-chat", fmt.Sprintf("hit-%d", index), "", "0")
		message.Text = "needle"
		id := saveContextMessage(t, fixture, message)
		sequences[index] = contextSequence(t, fixture, id)
	}
	query := contextSearchQuery("owner", "limit-chat", "needle", nil, 1)
	first, err := fixture.store.ReadLocalContext(fixture.ctx, query)
	if err != nil {
		t.Fatal(err)
	}
	page, ok := first.(ContextSearchResult)
	if !ok || len(page.Rows) != 1 || page.Rows[0].Message.Sequence != sequences[0] || page.ScannedCandidateCount != 1 || page.ScanComplete || page.NextCursor == nil || page.NextCursor.LastSequence != sequences[0] {
		t.Fatalf("first limited page=%#v", first)
	}
	continuation := contextSearchQuery("owner", "limit-chat", "needle", &page.ThroughSequence, 1)
	continuation.Cursor = page.NextCursor
	second, err := fixture.store.ReadLocalContext(fixture.ctx, continuation)
	if err != nil {
		t.Fatal(err)
	}
	page2, ok := second.(ContextSearchResult)
	if !ok || len(page2.Rows) != 1 || page2.Rows[0].Message.Sequence != sequences[1] {
		t.Fatalf("second limited page=%#v", second)
	}
}

func TestReadLocalContextSearchHonorsAggregateTextBudget(t *testing.T) {
	fixture := newContextFixture(t)
	for index := 0; index < 8; index++ {
		message := contextInbound("owner", "byte-budget-chat", fmt.Sprintf("body-%d", index), "", "0")
		message.Text = strings.Repeat("x", 32_000)
		saveContextMessage(t, fixture, message)
	}
	last := contextInbound("owner", "byte-budget-chat", "deferred-body", "", "0")
	last.Text = strings.Repeat("y", 7_000) + "needle"
	lastID := saveContextMessage(t, fixture, last)
	lastSequence := contextSequence(t, fixture, lastID)

	first, err := fixture.store.ReadLocalContext(fixture.ctx, contextSearchQuery("owner", "byte-budget-chat", "needle", nil, 16))
	if err != nil {
		t.Fatal(err)
	}
	page, ok := first.(ContextSearchResult)
	if !ok || len(page.Rows) != 0 || page.ScannedCandidateCount != 8 || page.ScanComplete || page.NextCursor == nil || page.NextCursor.LastSequence >= lastSequence {
		t.Fatalf("aggregate-budget page=%#v", first)
	}
	continuation := contextSearchQuery("owner", "byte-budget-chat", "needle", &page.ThroughSequence, 16)
	continuation.Cursor = page.NextCursor
	second, err := fixture.store.ReadLocalContext(fixture.ctx, continuation)
	if err != nil {
		t.Fatal(err)
	}
	final, ok := second.(ContextSearchResult)
	if !ok || len(final.Rows) != 1 || final.Rows[0].Message.Sequence != lastSequence || !final.ScanComplete {
		t.Fatalf("resumed aggregate-budget page=%#v", second)
	}
}

func TestContextSearchSQLProjectionGatesOverBudgetBody(t *testing.T) {
	fixture := newContextFixture(t)
	message := contextInbound("owner", "projection-chat", "bounded-body", "", "0")
	message.Text = strings.Repeat("z", 7_000)
	eventID := saveContextMessage(t, fixture, message)
	sequence := contextSequence(t, fixture, eventID)
	query := contextSearchQuery("owner", "projection-chat", "needle", nil, 16)
	row, valid, err := scanContextEvent(fixture.db.QueryRowContext(fixture.ctx,
		contextEventSQL("local_event", `sequence=? AND `+contextChatPredicate, contextSearchEventColumns),
		int64(6_144), sequence, query.Network, query.AccountID, query.PortalID, query.AccountID), query.ContextScope)
	if err != nil || valid || row.Message.Sequence != sequence || !row.textBudgetExceeded || row.textBytes != 7_000 || row.Message.Text != "" {
		t.Fatalf("SQL-gated projection row=%+v valid=%v err=%v; body should remain NULL while type/length remain available", row, valid, err)
	}
}

func TestReadLocalContextSearchDateOrderAndCursorIntegrity(t *testing.T) {
	fixture := newContextFixture(t)
	late := contextInbound("owner", "date-chat", "late-sequence", "", "0")
	late.SourceTime = time.Date(2026, 10, 3, 0, 0, 0, 0, time.UTC)
	late.Text = "needle late"
	lateID := saveContextMessage(t, fixture, late)
	early := contextInbound("owner", "date-chat", "early-time", "", "0")
	early.SourceTime = time.Date(2026, 10, 2, 0, 0, 0, 0, time.UTC)
	early.Text = "needle early"
	earlyID := saveContextMessage(t, fixture, early)
	earlySequence := contextSequence(t, fixture, earlyID)

	from := time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC)
	to := time.Date(2026, 10, 4, 0, 0, 0, 0, time.UTC)
	query := contextSearchQuery("owner", "date-chat", "needle", nil, 1)
	query.FromInclusive, query.ToExclusive = &from, &to
	first, err := fixture.store.ReadLocalContext(fixture.ctx, query)
	if err != nil {
		t.Fatal(err)
	}
	page, ok := first.(ContextSearchResult)
	if !ok || len(page.Rows) != 1 || page.Rows[0].Message.Sequence != earlySequence || page.Rows[0].SourceTimeOrder != "2026-10-02T00:00:00.000000000Z" || page.NextCursor == nil {
		t.Fatalf("source-time ordered page=%#v", first)
	}
	badCursor := *page.NextCursor
	badCursor.LastSourceTimeOrder = "2026-10-03T00:00:00.000000000Z"
	bad := query
	bad.ThroughSequence, bad.Cursor = &page.ThroughSequence, &badCursor
	result, err := fixture.store.ReadLocalContext(fixture.ctx, bad)
	contextSearchFailure(t, result, err, "scope_mismatch")

	lateSequence := contextSequence(t, fixture, lateID)
	if _, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_context_time_index SET source_time_order=? WHERE sequence=?`, "2026-10-02T23:00:00.000000000Z", lateSequence); err != nil {
		t.Fatal(err)
	}
	indexMismatch := query
	indexMismatch.Limit = 2
	result, err = fixture.store.ReadLocalContext(fixture.ctx, indexMismatch)
	if err != nil {
		if !errors.Is(err, ErrLocalContext) {
			t.Fatalf("selected date-index mismatch error=%v", err)
		}
	} else if _, ok := result.(ContextFailureResult); !ok {
		t.Fatalf("selected date-index mismatch returned %#v", result)
	}
}

func TestReadLocalContextSearchExcludesTombstonesAndRejectsMalformedText(t *testing.T) {
	t.Run("tombstone", func(t *testing.T) {
		fixture := newContextFixture(t)
		message := contextInbound("owner", "removed-chat", "removed", "part", "0")
		message.Text = "needle deleted"
		eventID := saveContextMessage(t, fixture, message)
		if _, err := fixture.store.SaveRemoval(fixture.ctx, InboundRemoval{
			Network: "whatsapp", AccountID: "owner", PortalID: "removed-chat", ReceiverID: "owner",
			MessageID: "removed", PartID: "part", MappedEventID: eventID,
		}); err != nil {
			t.Fatal(err)
		}
		result, err := fixture.store.ReadLocalContext(fixture.ctx, contextSearchQuery("owner", "removed-chat", "needle", nil, 16))
		if err != nil {
			t.Fatal(err)
		}
		page, ok := result.(ContextSearchResult)
		if !ok || len(page.Rows) != 0 || !page.ScanComplete {
			t.Fatalf("tombstone search=%#v", result)
		}
	})

	t.Run("blob text", func(t *testing.T) {
		fixture := newContextFixture(t)
		if _, err := fixture.db.ExecContext(fixture.ctx, `INSERT INTO local_event
			(event_id,network,account_id,portal_id,receiver_id,message_id,part_id,revision_id,sender_id,source_time,text,reply_to_id,media_handle)
			VALUES('malformed-text','whatsapp','owner','malformed-chat','owner','malformed-text','','0','peer',? ,x'666f6f','','')`,
			"2026-10-02T03:04:05Z"); err != nil {
			t.Fatal(err)
		}
		result, err := fixture.store.ReadLocalContext(fixture.ctx, contextSearchQuery("owner", "malformed-chat", "foo", nil, 16))
		if err != nil {
			if !errors.Is(err, ErrLocalContext) {
				t.Fatalf("malformed text error=%v", err)
			}
		} else if _, ok := result.(ContextFailureResult); !ok {
			t.Fatalf("malformed text returned %#v", result)
		}
	})

	t.Run("oversized text", func(t *testing.T) {
		fixture := newContextFixture(t)
		if _, err := fixture.db.ExecContext(fixture.ctx, `INSERT INTO local_event
			(event_id,network,account_id,portal_id,receiver_id,message_id,part_id,revision_id,sender_id,source_time,text,reply_to_id,media_handle)
			VALUES('oversized-text','whatsapp','owner','oversized-chat','owner','oversized-text','','0','peer',? ,?,'','')`,
			"2026-10-02T03:04:05Z", strings.Repeat("x", MaxTextBytes+1)); err != nil {
			t.Fatal(err)
		}
		result, err := fixture.store.ReadLocalContext(fixture.ctx, contextSearchQuery("owner", "oversized-chat", "x", nil, 16))
		if err != nil {
			if !errors.Is(err, ErrLocalContext) {
				t.Fatalf("oversized text error=%v", err)
			}
		} else if _, ok := result.(ContextFailureResult); !ok {
			t.Fatalf("oversized text returned %#v", result)
		}
	})
}

func TestReadLocalContextSearchRejectsForeignSelectedDateIndexKey(t *testing.T) {
	fixture := newContextFixture(t)
	message := contextInbound("owner", "foreign-chat", "foreign", "", "0")
	message.Text = "needle"
	eventID := saveContextMessage(t, fixture, message)
	sequence := contextSequence(t, fixture, eventID)
	key := "2026-10-02T03:04:05.123000000Z"
	if _, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_context_time_index SET portal_id='target-chat',source_time_order=? WHERE sequence=?`, key, sequence); err != nil {
		t.Fatal(err)
	}
	from := time.Date(2026, 10, 2, 0, 0, 0, 0, time.UTC)
	to := time.Date(2026, 10, 3, 0, 0, 0, 0, time.UTC)
	query := contextSearchQuery("owner", "target-chat", "needle", nil, 16)
	query.FromInclusive, query.ToExclusive = &from, &to
	result, err := fixture.store.ReadLocalContext(fixture.ctx, query)
	if err != nil {
		if !errors.Is(err, ErrLocalContext) {
			t.Fatalf("foreign selected index key error=%v", err)
		}
	} else if _, ok := result.(ContextFailureResult); !ok {
		t.Fatalf("foreign selected index key returned %#v", result)
	}
}

func TestReadLocalContextSearchUsesBoundedNamedIndexes(t *testing.T) {
	fixture := newContextFixture(t)
	for index := 0; index < 300; index++ {
		message := contextInbound("owner", fmt.Sprintf("unrelated-%03d", index), fmt.Sprintf("id-%03d", index), "", "0")
		message.Text = "decoy"
		saveContextMessage(t, fixture, message)
	}
	queries := []struct {
		name, sql, wantIndex string
		args                 []any
	}{
		{"sequence candidate", `EXPLAIN QUERY PLAN SELECT sequence FROM local_event INDEXED BY local_event_chat_sequence WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? AND sequence>? AND sequence<=? ORDER BY sequence ASC LIMIT 256`, "local_event_chat_sequence", []any{"whatsapp", "owner", "unrelated-000", "owner", 0, int64(300)}},
		{"time candidate", `EXPLAIN QUERY PLAN SELECT sequence,source_time_order FROM local_context_time_index INDEXED BY local_context_time_chat_order WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? AND valid=1 AND source_time_order>=? AND source_time_order<? AND (source_time_order,sequence)>(?,?) ORDER BY source_time_order,sequence LIMIT 256`, "local_context_time_chat_order", []any{"whatsapp", "owner", "unrelated-000", "owner", "2026-10-01T00:00:00.000000000Z", "2026-10-04T00:00:00.000000000Z", "2026-10-01T00:00:00.000000000Z", 0}},
		{"sequence integrity", `EXPLAIN QUERY PLAN SELECT EXISTS(SELECT 1 FROM local_event WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? AND sequence=?)`, "INTEGER PRIMARY KEY", []any{"whatsapp", "owner", "unrelated-000", "owner", int64(1)}},
		{"revision integrity", `EXPLAIN QUERY PLAN SELECT EXISTS(SELECT 1 FROM local_event WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=? AND part_id=? AND revision_id=?)`, "sqlite_autoindex_local_event_2", []any{"whatsapp", "owner", "unrelated-000", "owner", "id-000", "", "0"}},
	}
	for _, test := range queries {
		rows, err := fixture.db.QueryContext(fixture.ctx, test.sql, test.args...)
		if err != nil {
			t.Fatalf("%s explain: %v", test.name, err)
		}
		var details []string
		for rows.Next() {
			var id, parent, unused int
			var detail string
			if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
				rows.Close()
				t.Fatal(err)
			}
			details = append(details, detail)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			t.Fatal(err)
		}
		if err := rows.Close(); err != nil {
			t.Fatal(err)
		}
		plan := strings.Join(details, " | ")
		if !strings.Contains(plan, test.wantIndex) || strings.Contains(plan, "USE TEMP B-TREE") {
			t.Errorf("%s plan=%q; want named bounded index %q and no temp sort", test.name, plan, test.wantIndex)
		}
	}
}

func TestReadLocalContextSearchCancellationStopsBeforeFurtherSQL(t *testing.T) {
	path := filepath.Join(t.TempDir(), "context-search-cancel.db")
	entered := make(chan struct{}, 1)
	release := make(chan struct{})
	driverName := fmt.Sprintf("sqlite3_context_search_cancel_%d", time.Now().UnixNano())
	sql.Register(driverName, &sqlite3.SQLiteDriver{ConnectHook: func(conn *sqlite3.SQLiteConn) error {
		return conn.RegisterFunc("wait_for_search_cancel", func(value int64) int64 {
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
		select {
		case <-release:
		default:
			close(release)
		}
		_ = db.Close()
	})
	store, err := NewStore(context.Background(), db)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(context.Background(), `DROP TABLE local_context_time_index_progress;
		CREATE VIEW local_context_time_index_progress AS
		SELECT 1 AS id, wait_for_search_cancel(0) AS target_sequence, 0 AS cursor_sequence`); err != nil {
		t.Fatal(err)
	}
	from := time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC)
	to := time.Date(2026, 10, 2, 0, 0, 0, 0, time.UTC)
	query := contextSearchQuery("owner", "cancel-chat", "needle", nil, 1)
	query.FromInclusive, query.ToExclusive = &from, &to
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	finished := make(chan struct {
		result ContextResult
		err    error
	}, 1)
	go func() {
		result, err := store.ReadLocalContext(ctx, query)
		finished <- struct {
			result ContextResult
			err    error
		}{result, err}
	}()
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("search did not enter blocked SQL progress read")
	}
	cancel()
	select {
	case <-release:
	default:
		close(release)
	}
	select {
	case outcome := <-finished:
		if outcome.err == nil {
			if _, ok := outcome.result.(ContextSearchResult); ok {
				t.Fatalf("canceled search returned partial success: %#v", outcome.result)
			}
		}
	case <-time.After(5 * time.Second):
		t.Fatal("canceled search did not settle after SQL returned")
	}
	if _, err := db.ExecContext(context.Background(), `DROP VIEW local_context_time_index_progress;
		CREATE TABLE local_context_time_index_progress(id INTEGER PRIMARY KEY,target_sequence INTEGER NOT NULL,cursor_sequence INTEGER NOT NULL);
		INSERT INTO local_context_time_index_progress VALUES(1,0,0)`); err != nil {
		t.Fatalf("canceled search left the SQLite transaction/connection unavailable: %v", err)
	}
}
