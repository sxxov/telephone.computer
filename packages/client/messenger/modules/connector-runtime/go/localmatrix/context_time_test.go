package localmatrix

import (
	"errors"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestReadLocalContextOffsetWalksBoundedObservationPositions(t *testing.T) {
	fixture := newContextFixture(t)
	part := ""
	saveContextMessage(t, fixture, contextInbound("owner", "other-chat", "foreign-before", part, "0"))
	ids := make([]string, 40)
	positions := make([]int64, 0, 42)
	anchorPosition := -1
	for index := range ids {
		message := contextInbound("owner", "chat", string(rune('A'+index)), part, "0")
		ids[index] = saveContextMessage(t, fixture, message)
		positions = append(positions, contextSequence(t, fixture, ids[index]))
		if index == 19 {
			anchorPosition = len(positions) - 1
		}
		if index == 7 {
			removalID, err := fixture.store.SaveRemoval(fixture.ctx, InboundRemoval{
				Network: "whatsapp", AccountID: "owner", PortalID: "chat", ReceiverID: "owner",
				MessageID: message.MessageID, PartID: part, MappedEventID: ids[index],
			})
			if err != nil {
				t.Fatal(err)
			}
			var removalSequence int64
			if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT sequence FROM local_message_removal WHERE event_id=?`, removalID).Scan(&removalSequence); err != nil {
				t.Fatal(err)
			}
			positions = append(positions, removalSequence)
		}
	}
	anchor := contextSource(string(rune('A'+19)), &part, nil)

	for _, test := range []struct {
		name   string
		offset int
	}{
		{name: "previous one", offset: -1},
		{name: "previous sixteen", offset: -16},
		{name: "next one", offset: 1},
		{name: "next sixteen", offset: 16},
	} {
		t.Run(test.name, func(t *testing.T) {
			result, err := fixture.store.ReadLocalContext(fixture.ctx, ContextOffsetQuery{
				ContextScope: contextScope("owner", "chat", nil), Anchor: anchor, Offset: test.offset, Limit: 3,
			})
			if err != nil {
				t.Fatal(err)
			}
			page, ok := result.(ContextNeighborsResult)
			if !ok || len(page.Rows) != 3 || page.NextCursorSequence == nil {
				t.Fatalf("offset result=%#v", result)
			}
			firstPosition := anchorPosition + test.offset
			step := 1
			if test.offset < 0 {
				step = -1
			}
			for index, row := range page.Rows {
				want := positions[firstPosition+index*step]
				if row.Message.Sequence != want {
					t.Errorf("row %d sequence=%d, want %d", index, row.Message.Sequence, want)
				}
			}
			cursor := page.NextCursorSequence
			continued, err := fixture.store.ReadLocalContext(fixture.ctx, ContextOffsetQuery{
				ContextScope: contextScope("owner", "chat", &page.ThroughSequence), Anchor: anchor,
				Offset: test.offset, Limit: 2, CursorSequence: cursor,
			})
			if err != nil {
				t.Fatal(err)
			}
			continuedPage, ok := continued.(ContextNeighborsResult)
			if !ok || len(continuedPage.Rows) != 2 {
				t.Fatalf("continued offset result=%#v", continued)
			}
			for index, row := range continuedPage.Rows {
				want := positions[firstPosition+2*step+(index+1)*step]
				if row.Message.Sequence != want {
					t.Errorf("continued row %d sequence=%d, want %d", index, row.Message.Sequence, want)
				}
			}
		})
	}
}

func TestReadLocalContextOffsetRejectsShortDeletedAmbiguousAndForeignAnchors(t *testing.T) {
	for _, test := range []struct {
		name string
		seed func(t *testing.T, fixture contextFixture, part string) ContextSource
		want string
	}{
		{
			name: "short initial stream",
			seed: func(t *testing.T, fixture contextFixture, part string) ContextSource {
				saveContextMessage(t, fixture, contextInbound("owner", "chat", "only", part, "0"))
				return contextSource("only", &part, nil)
			},
			want: "offset_unavailable",
		},
		{
			name: "deleted anchor",
			seed: func(t *testing.T, fixture contextFixture, part string) ContextSource {
				id := saveContextMessage(t, fixture, contextInbound("owner", "chat", "removed", part, "0"))
				if _, err := fixture.store.SaveRemoval(fixture.ctx, InboundRemoval{
					Network: "whatsapp", AccountID: "owner", PortalID: "chat", ReceiverID: "owner", MessageID: "removed", PartID: part, MappedEventID: id,
				}); err != nil {
					t.Fatal(err)
				}
				return contextSource("removed", &part, nil)
			},
			want: "anchor_missing",
		},
		{
			name: "ambiguous anchor",
			seed: func(t *testing.T, fixture contextFixture, part string) ContextSource {
				saveContextMessage(t, fixture, contextInbound("owner", "chat", "same", part, "0"))
				if _, err := fixture.db.ExecContext(fixture.ctx, `INSERT INTO local_event(event_id,network,account_id,portal_id,receiver_id,message_id,part_id,revision_id,sender_id,source_time,observed_at,text,reply_to_id,media_handle) VALUES('same-first','whatsapp','owner','chat','owner','same','','','peer','2026-10-02T03:04:05.123Z','2026-10-02T03:04:05Z','x','','')`); err != nil {
					t.Fatal(err)
				}
				return contextSource("same", &part, nil)
			},
			want: "anchor_missing",
		},
		{
			name: "foreign chat anchor",
			seed: func(t *testing.T, fixture contextFixture, part string) ContextSource {
				saveContextMessage(t, fixture, contextInbound("owner", "other-chat", "foreign", part, "0"))
				return contextSource("foreign", &part, nil)
			},
			want: "anchor_missing",
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			fixture := newContextFixture(t)
			part := ""
			anchor := test.seed(t, fixture, part)
			if test.name == "short initial stream" {
				result, err := fixture.store.ReadLocalContext(fixture.ctx, ContextOffsetQuery{
					ContextScope: contextScope("owner", "chat", nil), Anchor: anchor, Offset: -16, Limit: 1,
				})
				failure, ok := result.(ContextFailureResult)
				if err != nil || !ok || failure.Status != test.want {
					t.Fatalf("short initial offset result=%#v err=%v", result, err)
				}
				return
			}
			result, err := fixture.store.ReadLocalContext(fixture.ctx, ContextOffsetQuery{
				ContextScope: contextScope("owner", "chat", nil), Anchor: anchor, Offset: 1, Limit: 1,
			})
			if err != nil {
				t.Fatal(err)
			}
			failure, ok := result.(ContextFailureResult)
			if !ok || failure.Status != test.want {
				t.Fatalf("invalid anchor result=%#v, want %q", result, test.want)
			}
		})
	}

	fixture := newContextFixture(t)
	part := ""
	saveContextMessage(t, fixture, contextInbound("owner", "chat", "anchor", part, "0"))
	for _, query := range []ContextOffsetQuery{
		{ContextScope: contextScope("owner", "chat", nil), Anchor: contextSource("anchor", &part, nil), Offset: 0, Limit: 1},
		{ContextScope: contextScope("owner", "chat", nil), Anchor: contextSource("anchor", &part, nil), Offset: 17, Limit: 1},
		{ContextScope: contextScope("owner", "chat", nil), Anchor: contextSource("anchor", &part, nil), Offset: -17, Limit: 1},
	} {
		if _, err := fixture.store.ReadLocalContext(fixture.ctx, query); !errors.Is(err, ErrLocalContext) {
			t.Fatalf("invalid offset query accepted: %+v err=%v", query, err)
		}
	}
}

func TestReadLocalContextOffsetCountsRemovalPositionsAndRejectsForeignCursors(t *testing.T) {
	fixture := newContextFixture(t)
	part := ""
	saveContextMessage(t, fixture, contextInbound("owner", "chat", "first", part, "0"))
	anchorID := saveContextMessage(t, fixture, contextInbound("owner", "chat", "anchor", part, "0"))
	foreignID := saveContextMessage(t, fixture, contextInbound("owner", "other-chat", "foreign", part, "0"))
	thirdID := saveContextMessage(t, fixture, contextInbound("owner", "chat", "third", part, "0"))
	fourthID := saveContextMessage(t, fixture, contextInbound("owner", "chat", "fourth", part, "0"))
	if _, err := fixture.store.SaveRemoval(fixture.ctx, InboundRemoval{
		Network: "whatsapp", AccountID: "owner", PortalID: "chat", ReceiverID: "owner",
		MessageID: "third", PartID: part, MappedEventID: thirdID,
	}); err != nil {
		t.Fatal(err)
	}
	anchorSequence := contextSequence(t, fixture, anchorID)
	fourthSequence := contextSequence(t, fixture, fourthID)
	foreignSequence := contextSequence(t, fixture, foreignID)
	if got := foreignSequence; got <= anchorSequence {
		t.Fatalf("foreign sequence %d should follow anchor %d", got, anchorSequence)
	}
	removalRow, err := fixture.db.QueryContext(fixture.ctx, `SELECT sequence FROM local_message_removal WHERE message_id='third'`)
	if err != nil {
		t.Fatal(err)
	}
	var removalSequence int64
	if !removalRow.Next() || removalRow.Scan(&removalSequence) != nil {
		removalRow.Close()
		t.Fatal("missing local removal sequence")
	}
	if err := removalRow.Close(); err != nil {
		t.Fatal(err)
	}
	removedSequence := contextSequence(t, fixture, thirdID)
	for _, test := range []struct {
		offset int
		want   int64
	}{
		{offset: 1, want: removedSequence},
		{offset: 2, want: fourthSequence},
		{offset: 3, want: removalSequence},
	} {
		result, err := fixture.store.ReadLocalContext(fixture.ctx, ContextOffsetQuery{
			ContextScope: contextScope("owner", "chat", nil), Anchor: contextSource("anchor", &part, nil), Offset: test.offset, Limit: 1,
		})
		if err != nil {
			t.Fatal(err)
		}
		page, ok := result.(ContextNeighborsResult)
		if !ok || len(page.Rows) != 1 || page.Rows[0].Message.Sequence != test.want {
			t.Fatalf("offset %+v result=%#v, want sequence %d", test, result, test.want)
		}
	}

	for _, cursor := range []*int64{int64Pointer(0), int64Pointer(-1), &anchorSequence, &foreignSequence, int64Pointer(999)} {
		_, err := fixture.store.ReadLocalContext(fixture.ctx, ContextOffsetQuery{
			ContextScope: contextScope("owner", "chat", &removalSequence),
			Anchor:       contextSource("anchor", &part, nil), Offset: 1, Limit: 1, CursorSequence: cursor,
		})
		if !errors.Is(err, ErrLocalContext) {
			t.Errorf("invalid offset cursor %v accepted: %v", *cursor, err)
		}
	}
}

func TestReadLocalContextTimeRangeOrdersExactSourceTimeAndBindsCursor(t *testing.T) {
	fixture := newContextFixture(t)
	part := ""
	from := time.Date(2026, 10, 2, 3, 4, 5, 0, time.UTC)
	to := from.Add(time.Second)
	makeMessage := func(id string, sourceTime time.Time) string {
		message := contextInbound("owner", "chat", id, part, "0")
		message.SourceTime = sourceTime
		return saveContextMessage(t, fixture, message)
	}
	makeMessage("before", from.Add(-time.Nanosecond))
	laterTimeID := makeMessage("later-time", from.Add(time.Nanosecond))
	tieTimeID := makeMessage("tie-time", from)
	firstTimeID := makeMessage("first-time", from)
	tieTimeLaterSequenceID := makeMessage("tie-time-later-sequence", from)
	makeMessage("end", to)

	query := ContextTimeRangeQuery{
		ContextScope: contextScope("owner", "chat", nil), FromInclusive: from, ToExclusive: to, Limit: 2,
	}
	result, err := fixture.store.ReadLocalContext(fixture.ctx, query)
	if err != nil {
		t.Fatal(err)
	}
	page, ok := result.(ContextTimeRangeResult)
	if !ok || len(page.Rows) != 2 || page.NextCursor == nil {
		t.Fatalf("first time range page=%#v", result)
	}
	if got := page.Rows[0].Message.EventID; got != tieTimeID {
		t.Fatalf("first tied-time row event=%q, want %q", got, tieTimeID)
	}
	if got := page.Rows[1].Message.EventID; got != firstTimeID {
		t.Fatalf("second tied-time row event=%q, want %q", got, firstTimeID)
	}
	if page.Rows[0].SourceTimeOrder == "" || page.Rows[0].SourceTimeOrder != page.Rows[1].SourceTimeOrder || page.Rows[0].Message.Sequence >= page.Rows[1].Message.Sequence {
		t.Fatalf("time order keys=%q and %q", page.Rows[0].SourceTimeOrder, page.Rows[1].SourceTimeOrder)
	}
	continued, err := fixture.store.ReadLocalContext(fixture.ctx, ContextTimeRangeQuery{
		ContextScope: contextScope("owner", "chat", &page.ThroughSequence), FromInclusive: from,
		ToExclusive: to, Limit: 2, Cursor: page.NextCursor,
	})
	if err != nil {
		t.Fatal(err)
	}
	continuedPage, ok := continued.(ContextTimeRangeResult)
	if !ok || len(continuedPage.Rows) != 2 || continuedPage.NextCursor != nil || continuedPage.Rows[0].Message.EventID != tieTimeLaterSequenceID || continuedPage.Rows[1].Message.EventID != laterTimeID {
		t.Fatalf("continued time range page=%#v", continued)
	}

	badCursor := *page.NextCursor
	badCursor.FromInclusive = from.Add(time.Nanosecond).UTC().Format("2006-01-02T15:04:05.000000000Z")
	if _, err := fixture.store.ReadLocalContext(fixture.ctx, ContextTimeRangeQuery{
		ContextScope: contextScope("owner", "chat", &page.ThroughSequence), FromInclusive: from,
		ToExclusive: to, Limit: 2, Cursor: &badCursor,
	}); !errors.Is(err, ErrLocalContext) {
		t.Fatalf("bounds-mismatched cursor error=%v", err)
	}
	validBoundary, err := fixture.store.ReadLocalContext(fixture.ctx, ContextTimeRangeQuery{
		ContextScope: contextScope("owner", "chat", nil), FromInclusive: from, ToExclusive: from.Add(31 * 24 * time.Hour), Limit: 1,
	})
	if err != nil {
		t.Fatalf("31-day range rejected: %v", err)
	}
	if _, ok := validBoundary.(ContextTimeRangeResult); !ok {
		t.Fatalf("31-day range result=%#v", validBoundary)
	}
}

func TestReadLocalContextTimeRangeFailsClosedForProbeMismatchAndInvalidBounds(t *testing.T) {
	fixture := newContextFixture(t)
	part := ""
	from := time.Date(2026, 10, 2, 3, 4, 5, 0, time.UTC)
	message := contextInbound("owner", "chat", "indexed", part, "0")
	message.SourceTime = from
	eventID := saveContextMessage(t, fixture, message)
	if _, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_event SET source_time=? WHERE event_id=?`, from.Add(time.Second).Format(time.RFC3339Nano), eventID); err != nil {
		t.Fatal(err)
	}
	result, err := fixture.store.ReadLocalContext(fixture.ctx, ContextTimeRangeQuery{
		ContextScope: contextScope("owner", "chat", nil), FromInclusive: from, ToExclusive: from.Add(2 * time.Second), Limit: 1,
	})
	if !errors.Is(err, ErrLocalContext) {
		t.Fatalf("source probe mismatch result=%#v err=%v", result, err)
	}

	for _, query := range []ContextTimeRangeQuery{
		{ContextScope: contextScope("owner", "chat", nil), FromInclusive: from, ToExclusive: from, Limit: 1},
		{ContextScope: contextScope("owner", "chat", nil), FromInclusive: from, ToExclusive: from.Add(32 * 24 * time.Hour), Limit: 1},
		{ContextScope: contextScope("owner", "chat", nil), FromInclusive: time.Time{}, ToExclusive: from, Limit: 1},
		{ContextScope: contextScope("owner", "chat", nil), FromInclusive: from, ToExclusive: from.Add(time.Second), Limit: 0},
		{ContextScope: contextScope("owner", "chat", nil), FromInclusive: from, ToExclusive: from.Add(time.Second), Limit: MaxContextItems + 1},
	} {
		if _, err := fixture.store.ReadLocalContext(fixture.ctx, query); !errors.Is(err, ErrLocalContext) {
			t.Errorf("invalid time range accepted: %+v err=%v", query, err)
		}
	}
}

func TestReadLocalContextTimeRangeRequiresCompleteIndexAndValidIdentity(t *testing.T) {
	from := time.Date(2026, 10, 2, 3, 4, 5, 0, time.UTC)
	for _, test := range []struct {
		name      string
		mutate    func(t *testing.T, fixture contextFixture, sequence int64)
		want      string
		wantError bool
	}{
		{
			name: "backfill incomplete",
			mutate: func(t *testing.T, fixture contextFixture, sequence int64) {
				if _, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_context_time_index_progress SET target_sequence=?,cursor_sequence=0 WHERE id=1`, sequence+1); err != nil {
					t.Fatal(err)
				}
			},
			want: "index_incomplete",
		},
		{
			name: "invalid zero index marker",
			mutate: func(t *testing.T, fixture contextFixture, sequence int64) {
				if _, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_context_time_index SET valid=0,source_time_order=NULL WHERE sequence=?`, sequence); err != nil {
					t.Fatal(err)
				}
			},
			want: "source_time_unavailable",
		},
		{
			name: "malformed source identity",
			mutate: func(t *testing.T, fixture contextFixture, sequence int64) {
				if _, err := fixture.db.ExecContext(fixture.ctx, `PRAGMA ignore_check_constraints=ON`); err != nil {
					t.Fatal(err)
				}
				if _, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_event SET account_id=?,receiver_id=? WHERE sequence=?`, "owner\x00foreign", "owner\x00foreign", sequence); err != nil {
					t.Fatal(err)
				}
			},
			wantError: true,
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			fixture := newContextFixture(t)
			part := ""
			message := contextInbound("owner", "chat", "indexed", part, "0")
			message.SourceTime = from
			eventID := saveContextMessage(t, fixture, message)
			sequence := contextSequence(t, fixture, eventID)
			test.mutate(t, fixture, sequence)
			result, err := fixture.store.ReadLocalContext(fixture.ctx, ContextTimeRangeQuery{
				ContextScope: contextScope("owner", "chat", nil), FromInclusive: from, ToExclusive: from.Add(time.Second), Limit: 1,
			})
			if test.wantError {
				if !errors.Is(err, ErrLocalContext) {
					t.Fatalf("time-range malformed identity result=%#v err=%v", result, err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			failure, ok := result.(ContextFailureResult)
			if !ok || failure.Status != test.want {
				t.Fatalf("time-range failure=%#v, want status %q", result, test.want)
			}
		})
	}
}

func TestLocalContextTimeRangeUsesNamedIndexWithLargeForeignChat(t *testing.T) {
	fixture := newContextFixture(t)
	part := ""
	for index := 0; index < 1024; index++ {
		message := contextInbound("owner", "large-foreign-chat", "foreign-"+strconv.Itoa(index), part, "0")
		if _, err := fixture.store.SaveInbound(fixture.ctx, message); err != nil {
			t.Fatal(err)
		}
	}
	message := contextInbound("owner", "target-chat", "target", part, "0")
	if _, err := fixture.store.SaveInbound(fixture.ctx, message); err != nil {
		t.Fatal(err)
	}
	rows, err := fixture.db.QueryContext(fixture.ctx, `EXPLAIN QUERY PLAN
SELECT sequence,source_time_order FROM local_context_time_index INDEXED BY local_context_time_chat_order
WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? AND valid=1
AND source_time_order>=? AND source_time_order<?
ORDER BY source_time_order,sequence LIMIT 17`,
		"whatsapp", "owner", "target-chat", "owner", "2026-10-02T00:00:00.000000000Z", "2026-10-03T00:00:00.000000000Z")
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var plan string
	for rows.Next() {
		var id, parent, unused int
		var detail string
		if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
			t.Fatal(err)
		}
		plan += detail + "\n"
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(plan, "local_context_time_chat_order") || strings.Contains(plan, "USE TEMP B-TREE") {
		t.Fatalf("time-range query plan does not use bounded named index:\n%s", plan)
	}
}
