package localmatrix

import (
	"context"
	"database/sql"
	"errors"
	"math"
	"path/filepath"
	"testing"
	"time"

	_ "github.com/mattn/go-sqlite3"
)

type contextFixture struct {
	ctx   context.Context
	db    *sql.DB
	store *Store
}

func newContextFixture(t *testing.T) contextFixture {
	t.Helper()
	ctx := context.Background()
	db, err := sql.Open("sqlite3", filepath.Join(t.TempDir(), "context.db"))
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	store, err := NewStore(ctx, db)
	if err != nil {
		_ = db.Close()
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	return contextFixture{ctx: ctx, db: db, store: store}
}

func contextScope(accountID, portalID string, through *int64) ContextScope {
	return ContextScope{Network: "whatsapp", AccountID: accountID, PortalID: portalID, ThroughSequence: through}
}

func contextSource(messageID string, partID, revisionID *string) ContextSource {
	return ContextSource{MessageID: messageID, PartID: partID, RevisionID: revisionID}
}

func contextInbound(accountID, portalID, messageID, partID, revisionID string) InboundMessage {
	return InboundMessage{
		Network: "whatsapp", AccountID: accountID, PortalID: portalID, ReceiverID: accountID,
		MessageID: messageID, PartID: partID, RevisionID: revisionID, SenderID: "peer",
		SourceTime: time.Date(2026, 10, 2, 3, 4, 5, 123_000_000, time.UTC), Text: "context body",
	}
}

func saveContextMessage(t *testing.T, fixture contextFixture, message InboundMessage) string {
	t.Helper()
	eventID, err := fixture.store.SaveInbound(fixture.ctx, message)
	if err != nil {
		t.Fatal(err)
	}
	return eventID
}

func contextSequence(t *testing.T, fixture contextFixture, eventID string) int64 {
	t.Helper()
	var sequence int64
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT sequence FROM local_event WHERE event_id=?`, eventID).Scan(&sequence); err != nil {
		t.Fatal(err)
	}
	return sequence
}

func TestReadLocalContextIDsPreserveOrderAndFirstMarkerSemantics(t *testing.T) {
	fixture := newContextFixture(t)
	part, zeroRevision := "", "0"
	first := contextInbound("owner", "chat", "first", part, zeroRevision)
	first.Text = "first marker"
	firstID := saveContextMessage(t, fixture, first)
	edit := contextInbound("owner", "chat", "edited", part, "edit:1")
	editID := saveContextMessage(t, fixture, edit)

	query := ContextIDsQuery{
		ContextScope: contextScope("owner", "chat", nil),
		Sources: []ContextSource{
			contextSource("edited", &part, stringPointer("edit:1")),
			contextSource("missing", &part, nil),
			contextSource("first", &part, nil),
			contextSource("edited", &part, stringPointer("edit:1")),
			contextSource("first", &part, &zeroRevision),
			contextSource("first", nil, nil),
		},
	}
	result, err := fixture.store.ReadLocalContext(fixture.ctx, query)
	if err != nil {
		t.Fatal(err)
	}
	ids, ok := result.(ContextIDsResult)
	if !ok || len(ids.Items) != len(query.Sources) || ids.ThroughSequence != 2 {
		t.Fatalf("IDs result = %#v", result)
	}
	for i, want := range []string{"found", "missing", "found", "found", "unavailable", "unavailable"} {
		if ids.Items[i].Status != want {
			t.Errorf("item %d status=%q, want %q", i, ids.Items[i].Status, want)
		}
	}
	if ids.Items[0].Row.Message.EventID != editID || ids.Items[2].Row.Message.EventID != firstID || ids.Items[3].Row.Message.EventID != editID {
		t.Fatal("repeated IDs or request order changed")
	}
}

func TestReadLocalContextIDsAmbiguityAndCoveringRemoval(t *testing.T) {
	t.Run("first marker ambiguity", func(t *testing.T) {
		fixture := newContextFixture(t)
		part := "part"
		saveContextMessage(t, fixture, contextInbound("owner", "chat", "same", part, "0"))
		// Distinct stored IDs with both first-event markers model a legacy/corrupt local DB.
		if _, err := fixture.db.ExecContext(fixture.ctx, `INSERT INTO local_event(event_id,network,account_id,portal_id,receiver_id,message_id,part_id,revision_id,sender_id,source_time,observed_at,text,reply_to_id,media_handle) VALUES('legacy-empty-marker','whatsapp','owner','chat','owner','same','part','','peer','2026-10-02T03:04:05.123Z','2026-10-02T03:04:05Z','x','','')`); err != nil {
			t.Fatal(err)
		}
		result, err := fixture.store.ReadLocalContext(fixture.ctx, ContextIDsQuery{
			ContextScope: contextScope("owner", "chat", nil), Sources: []ContextSource{contextSource("same", &part, nil)},
		})
		if err != nil {
			t.Fatal(err)
		}
		if got := result.(ContextIDsResult).Items[0].Status; got != "ambiguous" {
			t.Fatalf("status=%q, want ambiguous", got)
		}
	})

	t.Run("missing source with tombstone", func(t *testing.T) {
		fixture := newContextFixture(t)
		part := "part"
		message := contextInbound("owner", "chat", "removed", part, "0")
		mapped := saveContextMessage(t, fixture, message)
		if _, err := fixture.store.SaveRemoval(fixture.ctx, InboundRemoval{
			Network: "whatsapp", AccountID: "owner", PortalID: "chat", ReceiverID: "owner",
			MessageID: "removed", PartID: part, MappedEventID: mapped,
		}); err != nil {
			t.Fatal(err)
		}
		result, err := fixture.store.ReadLocalContext(fixture.ctx, ContextIDsQuery{
			ContextScope: contextScope("owner", "chat", nil), Sources: []ContextSource{contextSource("removed", &part, stringPointer("edit:2"))},
		})
		if err != nil {
			t.Fatal(err)
		}
		item := result.(ContextIDsResult).Items[0]
		if item.Status != "deleted" || item.Row == nil || item.Row.RowKind != "removal" || item.Row.Message.MessageID != "removed" {
			t.Fatalf("covering removal = %+v", item)
		}
	})
}

func stringPointer(value string) *string { return &value }

func TestReadLocalContextDoesNotRepositionMissingAnchor(t *testing.T) {
	fixture := newContextFixture(t)
	part := ""
	for _, id := range []string{"first", "second", "third"} {
		saveContextMessage(t, fixture, contextInbound("owner", "chat", id, part, "0"))
	}
	result, err := fixture.store.ReadLocalContext(fixture.ctx, ContextNeighborsQuery{
		ContextScope: contextScope("owner", "chat", nil), Anchor: contextSource("absent", &part, nil), Direction: "before", Limit: 2,
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := result.(ContextFailureResult).Status; got != "anchor_missing" {
		t.Fatalf("missing anchor status=%q", got)
	}
}

func TestReadLocalContextDeletionRetainsOnlySafeMetadata(t *testing.T) {
	fixture := newContextFixture(t)
	part := "photo"
	message := contextInbound("owner", "chat", "removed", part, "0")
	message.Text, message.MediaHandle = "secret deleted body", "private-media-handle"
	message.ReplyToID, message.ReplyToPartID = "reply-secret", &part
	originalAt := message.SourceTime
	message.OriginalMessageAt = &originalAt
	mapped := saveContextMessage(t, fixture, message)
	removalID, err := fixture.store.SaveRemoval(fixture.ctx, InboundRemoval{
		Network: "whatsapp", AccountID: "owner", PortalID: "chat", ReceiverID: "owner",
		MessageID: "removed", PartID: part, MappedEventID: mapped,
	})
	if err != nil {
		t.Fatal(err)
	}

	result, err := fixture.store.ReadLocalContext(fixture.ctx, ContextIDsQuery{
		ContextScope: contextScope("owner", "chat", nil), Sources: []ContextSource{contextSource("removed", &part, nil)},
	})
	if err != nil {
		t.Fatal(err)
	}
	item := result.(ContextIDsResult).Items[0]
	if item.Status != "deleted" || item.Row == nil || item.Row.RowKind != "event" || !item.Row.Message.Removed {
		t.Fatalf("deleted original metadata = %+v", item)
	}
	messageRow := item.Row.Message
	if messageRow.Text != "" || messageRow.ReplyToID != "" || messageRow.ReplyToPartID != nil || messageRow.MediaHandle != "" || messageRow.OriginalMessageAt != nil || item.Row.MediaPresent {
		t.Fatalf("deleted event exposed scrubbed content: %+v media=%v", messageRow, item.Row.MediaPresent)
	}

	neighbor, err := fixture.store.ReadLocalContext(fixture.ctx, ContextNeighborsQuery{
		ContextScope: contextScope("owner", "chat", nil), Anchor: contextSource("removed", &part, nil), Direction: "after", Limit: 3,
	})
	if err != nil {
		t.Fatal(err)
	}
	rows := neighbor.(ContextNeighborsResult).Rows
	if len(rows) != 1 || rows[0].RowKind != "removal" || rows[0].Message.EventID != removalID || rows[0].Message.Text != "" {
		t.Fatalf("tombstone neighbor = %+v", rows)
	}
}

func TestReadLocalContextCorruptRowsAreUnavailableOrFailWholePage(t *testing.T) {
	for _, test := range []struct {
		name  string
		field string
		value any
	}{
		{name: "event ID too long", field: "event_id", value: string(make([]byte, 257))},
		{name: "source time malformed", field: "source_time", value: "not-an-instant"},
		{name: "source time too long", field: "source_time", value: string(make([]byte, 65))},
		{name: "observed time too long", field: "observed_at", value: string(make([]byte, 65))},
		{name: "original time malformed", field: "original_message_at", value: "not-an-instant"},
		{name: "text too long", field: "text", value: string(make([]byte, MaxTextBytes+1))},
		{name: "text NUL", field: "text", value: "bad\x00text"},
		{name: "reply ID too long", field: "reply_to_id", value: string(make([]byte, 257))},
		{name: "reply part without reply", field: "reply_to_part_id", value: "part"},
		{name: "reply part too long", field: "reply_to_part_id", value: string(make([]byte, 257))},
	} {
		t.Run(test.name, func(t *testing.T) {
			fixture := newContextFixture(t)
			part := ""
			message := contextInbound("owner", "chat", "corrupt", part, "0")
			eventID := saveContextMessage(t, fixture, message)
			if _, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_event SET `+test.field+`=? WHERE event_id=?`, test.value, eventID); err != nil {
				t.Fatal(err)
			}
			result, err := fixture.store.ReadLocalContext(fixture.ctx, ContextIDsQuery{
				ContextScope: contextScope("owner", "chat", nil), Sources: []ContextSource{contextSource("corrupt", &part, nil)},
			})
			if err != nil {
				t.Fatal(err)
			}
			item := result.(ContextIDsResult).Items[0]
			if item.Status != "unavailable" || item.Row != nil {
				t.Fatalf("corrupt ID result = %+v", item)
			}
		})
	}

	t.Run("oversized requested identity is rejected", func(t *testing.T) {
		fixture := newContextFixture(t)
		part := ""
		_, err := fixture.store.ReadLocalContext(fixture.ctx, ContextIDsQuery{
			ContextScope: contextScope("owner", "chat", nil), Sources: []ContextSource{contextSource(string(make([]byte, 257)), &part, nil)},
		})
		if !errors.Is(err, ErrLocalContext) {
			t.Fatalf("oversized requested ID error=%v", err)
		}
	})

	t.Run("corrupt lookahead fails whole page", func(t *testing.T) {
		fixture := newContextFixture(t)
		part := ""
		corrupt := contextInbound("owner", "chat", "corrupt-lookahead", part, "0")
		corruptID := saveContextMessage(t, fixture, corrupt)
		first := saveContextMessage(t, fixture, contextInbound("owner", "chat", "first", part, "0"))
		anchor := contextInbound("owner", "chat", "anchor", part, "0")
		saveContextMessage(t, fixture, anchor)
		if _, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_event SET text=? WHERE event_id=?`, "bad\x00text", corruptID); err != nil {
			t.Fatal(err)
		}
		_, err := fixture.store.ReadLocalContext(fixture.ctx, ContextNeighborsQuery{
			ContextScope: contextScope("owner", "chat", nil), Anchor: contextSource("anchor", &part, nil), Direction: "before", Limit: 1,
		})
		if !errors.Is(err, ErrLocalContext) {
			t.Fatalf("invalid lookahead error=%v; first row=%s", err, first)
		}
	})
}

func TestReadLocalContextHighWaterDetectsAppendButAllowsSameRowEnrichment(t *testing.T) {
	fixture := newContextFixture(t)
	part := ""
	message := contextInbound("owner", "chat", "original", part, "0")
	eventID := saveContextMessage(t, fixture, message)
	through := contextSequence(t, fixture, eventID)
	scope := contextScope("owner", "chat", &through)

	message.OriginalMessageAt = &message.SourceTime
	if replayID := saveContextMessage(t, fixture, message); replayID != eventID {
		t.Fatal("same source event changed identity during timestamp enrichment")
	}
	result, err := fixture.store.ReadLocalContext(fixture.ctx, ContextIDsQuery{
		ContextScope: scope, Sources: []ContextSource{contextSource("original", &part, nil)},
	})
	if err != nil {
		t.Fatal(err)
	}
	item := result.(ContextIDsResult).Items[0]
	if item.Status != "found" || item.Row.Message.OriginalMessageAt == nil || !item.Row.Message.OriginalMessageAt.Equal(message.SourceTime) {
		t.Fatalf("same-watermark enrichment = %+v", item)
	}

	saveContextMessage(t, fixture, contextInbound("owner", "chat", "later", part, "0"))
	changed, err := fixture.store.ReadLocalContext(fixture.ctx, ContextIDsQuery{
		ContextScope: scope, Sources: []ContextSource{contextSource("original", &part, nil)},
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := changed.(ContextFailureResult).Status; got != "changed" {
		t.Fatalf("stale high-water status=%q", got)
	}
}

func TestReadLocalContextScopeAndForeignReceiverAreClosed(t *testing.T) {
	fixture := newContextFixture(t)
	part := ""
	saveContextMessage(t, fixture, contextInbound("owner", "chat", "one", part, "0"))
	query := ContextIDsQuery{ContextScope: contextScope("owner", "chat", nil), Sources: []ContextSource{contextSource("one", &part, nil)}}
	for _, scope := range []ContextScope{
		contextScope("another-owner", "chat", nil), contextScope("owner", "another-chat", nil),
	} {
		changed := query
		changed.ContextScope = scope
		result, err := fixture.store.ReadLocalContext(fixture.ctx, changed)
		if err != nil {
			t.Fatal(err)
		}
		if result.(ContextIDsResult).Items[0].Status != "missing" {
			t.Fatalf("foreign scope result=%+v", result)
		}
	}
	if _, err := fixture.db.ExecContext(fixture.ctx, `INSERT INTO local_event(sequence,event_id,network,account_id,portal_id,receiver_id,message_id,part_id,revision_id,sender_id,source_time,observed_at,text,reply_to_id,media_handle) VALUES(100,'foreign-receiver','whatsapp','owner','chat','different','foreign','','0','peer','2026-10-02T03:04:05.123Z','2026-10-02T03:04:05Z','x','','')`); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.store.ReadLocalContext(fixture.ctx, query); !errors.Is(err, ErrLocalContext) {
		t.Fatalf("foreign receiver query error=%v, want ErrLocalContext", err)
	}
}

func TestReadLocalContextNeighborCursorAndTombstoneContinuation(t *testing.T) {
	fixture := newContextFixture(t)
	part := ""
	firstID := saveContextMessage(t, fixture, contextInbound("owner", "chat", "first", part, "0"))
	secondID := saveContextMessage(t, fixture, contextInbound("owner", "chat", "second", part, "0"))
	saveContextMessage(t, fixture, contextInbound("owner", "other-chat", "foreign-cursor", part, "0"))
	thirdID := saveContextMessage(t, fixture, contextInbound("owner", "chat", "third", part, "0"))
	first, second, third := contextSequence(t, fixture, firstID), contextSequence(t, fixture, secondID), contextSequence(t, fixture, thirdID)
	anchor := contextSource("second", &part, nil)
	for _, test := range []struct {
		name      string
		direction string
		cursor    *int64
	}{
		{name: "cursor on anchor", direction: "before", cursor: &second},
		{name: "cursor beyond high water", direction: "after", cursor: int64Pointer(third + 1)},
		{name: "zero cursor", direction: "after", cursor: int64Pointer(0)},
		{name: "negative cursor", direction: "after", cursor: int64Pointer(-1)},
		{name: "cursor wrong direction before", direction: "after", cursor: &first},
		{name: "cursor wrong direction after", direction: "before", cursor: &third},
	} {
		t.Run(test.name, func(t *testing.T) {
			_, err := fixture.store.ReadLocalContext(fixture.ctx, ContextNeighborsQuery{
				ContextScope: contextScope("owner", "chat", &third), Anchor: anchor, Direction: test.direction, Limit: 1, CursorSequence: test.cursor,
			})
			if !errors.Is(err, ErrLocalContext) {
				t.Fatalf("cursor error=%v", err)
			}
		})
	}
	foreignCursor := second + 1
	if _, err := fixture.store.ReadLocalContext(fixture.ctx, ContextNeighborsQuery{
		ContextScope: contextScope("owner", "chat", &third), Anchor: anchor, Direction: "after", Limit: 1, CursorSequence: &foreignCursor,
	}); !errors.Is(err, ErrLocalContext) {
		t.Fatalf("cursor in another chat sequence error=%v", err)
	}

	if _, err := fixture.store.SaveRemoval(fixture.ctx, InboundRemoval{
		Network: "whatsapp", AccountID: "owner", PortalID: "chat", ReceiverID: "owner", MessageID: "third", PartID: part, MappedEventID: thirdID,
	}); err != nil {
		t.Fatal(err)
	}
	// The removal advances high-water, so restart at that watermark and step through its tombstone row.
	var high int64
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT MAX(sequence) FROM (SELECT sequence FROM local_event WHERE network='whatsapp' AND account_id='owner' AND portal_id='chat' AND receiver_id='owner' UNION ALL SELECT sequence FROM local_message_removal WHERE network='whatsapp' AND account_id='owner' AND portal_id='chat' AND receiver_id='owner')`).Scan(&high); err != nil {
		t.Fatal(err)
	}
	continued, err := fixture.store.ReadLocalContext(fixture.ctx, ContextNeighborsQuery{
		ContextScope: contextScope("owner", "chat", nil), Anchor: anchor, Direction: "after", Limit: 1,
	})
	if err != nil {
		t.Fatal(err)
	}
	page := continued.(ContextNeighborsResult)
	if page.ThroughSequence != high || len(page.Rows) != 1 || page.Rows[0].RowKind != "event" || !page.Rows[0].Message.Removed || page.NextCursorSequence == nil || *page.NextCursorSequence != third {
		t.Fatalf("first tombstone page=%+v", page)
	}
	last, err := fixture.store.ReadLocalContext(fixture.ctx, ContextNeighborsQuery{
		ContextScope: contextScope("owner", "chat", &page.ThroughSequence), Anchor: anchor, Direction: "after", Limit: 1, CursorSequence: page.NextCursorSequence,
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := last.(ContextNeighborsResult).Rows; len(got) != 1 || got[0].RowKind != "removal" {
		t.Fatalf("continued removal tombstone=%+v", got)
	}
	stale, err := fixture.store.ReadLocalContext(fixture.ctx, ContextNeighborsQuery{
		ContextScope: contextScope("owner", "chat", &third), Anchor: anchor, Direction: "after", Limit: 1, CursorSequence: &third,
	})
	failure, ok := stale.(ContextFailureResult)
	if err != nil || !ok || failure.Status != "changed" {
		t.Fatalf("changed snapshot result=%#v err=%v", stale, err)
	}
}

func int64Pointer(value int64) *int64 { return &value }

func TestReadLocalContextNeighborBoundsLookaheadAndInt64Sequences(t *testing.T) {
	t.Run("invalid bounds", func(t *testing.T) {
		fixture := newContextFixture(t)
		part := ""
		for _, query := range []ContextNeighborsQuery{
			{ContextScope: contextScope("owner", "chat", nil), Anchor: contextSource("x", &part, nil), Direction: "sideways", Limit: 1},
			{ContextScope: contextScope("owner", "chat", nil), Anchor: contextSource("x", &part, nil), Direction: "before", Limit: 0},
			{ContextScope: contextScope("owner", "chat", nil), Anchor: contextSource("x", &part, nil), Direction: "after", Limit: MaxContextItems + 1},
			{ContextScope: contextScope("owner", "chat", int64Pointer(0)), Anchor: contextSource("x", &part, nil), Direction: "after", Limit: 1},
			{ContextScope: contextScope("owner", "chat", int64Pointer(-1)), Anchor: contextSource("x", &part, nil), Direction: "after", Limit: 1, CursorSequence: int64Pointer(1)},
			{ContextScope: contextScope("owner", "chat", nil), Anchor: contextSource("x", &part, nil), Direction: "after", Limit: 1, CursorSequence: int64Pointer(1)},
		} {
			if _, err := fixture.store.ReadLocalContext(fixture.ctx, query); !errors.Is(err, ErrLocalContext) {
				t.Fatalf("invalid query accepted: %+v err=%v", query, err)
			}
		}
	})

	t.Run("whole result rejects lookahead corruption", func(t *testing.T) {
		fixture := newContextFixture(t)
		part := ""
		badID := saveContextMessage(t, fixture, contextInbound("owner", "chat", "bad-before", part, "0"))
		saveContextMessage(t, fixture, contextInbound("owner", "chat", "old", part, "0"))
		saveContextMessage(t, fixture, contextInbound("owner", "chat", "anchor", part, "0"))
		if _, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_event SET text=? WHERE event_id=?`, "bad\x00text", badID); err != nil {
			t.Fatal(err)
		}
		_, err := fixture.store.ReadLocalContext(fixture.ctx, ContextNeighborsQuery{
			ContextScope: contextScope("owner", "chat", nil), Anchor: contextSource("anchor", &part, nil), Direction: "before", Limit: 1,
		})
		if !errors.Is(err, ErrLocalContext) {
			t.Fatalf("lookahead failure error=%v", err)
		}
	})

	t.Run("maximum signed sequence", func(t *testing.T) {
		fixture := newContextFixture(t)
		if _, err := fixture.db.ExecContext(fixture.ctx, `INSERT INTO local_event(sequence,event_id,network,account_id,portal_id,receiver_id,message_id,part_id,revision_id,sender_id,source_time,observed_at,text,reply_to_id,media_handle) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, int64(math.MaxInt64), "max-event", "whatsapp", "owner", "chat", "owner", "max", "", "1", "peer", "2026-10-02T03:04:05.123Z", "2026-10-02T03:04:05Z", "x", "", ""); err != nil {
			t.Fatal(err)
		}
		result, err := fixture.store.ReadLocalContext(fixture.ctx, ContextIDsQuery{ContextScope: contextScope("owner", "chat", nil), Sources: []ContextSource{contextSource("max", stringPointer(""), stringPointer("1"))}})
		if err != nil {
			t.Fatal(err)
		}
		if got := result.(ContextIDsResult).ThroughSequence; got != int64(math.MaxInt64) {
			t.Fatalf("max high-water=%d", got)
		}
	})

	t.Run("cross-table sequence tie fails closed", func(t *testing.T) {
		fixture := newContextFixture(t)
		if _, err := fixture.db.ExecContext(fixture.ctx, `INSERT INTO local_event(sequence,event_id,network,account_id,portal_id,receiver_id,message_id,part_id,revision_id,sender_id,source_time,observed_at,text,reply_to_id,media_handle) VALUES(1,'same-event','whatsapp','owner','chat','owner','event','','1','peer','2026-10-02T03:04:05.123Z','2026-10-02T03:04:05Z','x','','')`); err != nil {
			t.Fatal(err)
		}
		if _, err := fixture.db.ExecContext(fixture.ctx, `INSERT INTO local_message_removal(sequence,event_id,network,account_id,portal_id,receiver_id,message_id,observed_at) VALUES(1,'same-removal','whatsapp','owner','chat','owner','removed','2026-10-02T03:04:05Z')`); err != nil {
			t.Fatal(err)
		}
		_, err := fixture.store.ReadLocalContext(fixture.ctx, ContextIDsQuery{ContextScope: contextScope("owner", "chat", nil), Sources: []ContextSource{contextSource("event", stringPointer(""), stringPointer("1"))}})
		if !errors.Is(err, ErrLocalContext) {
			t.Fatalf("cross-table tie error=%v", err)
		}
	})

	t.Run("first marker sibling outside page is ambiguous", func(t *testing.T) {
		fixture := newContextFixture(t)
		part := ""
		saveContextMessage(t, fixture, contextInbound("owner", "chat", "anchor", part, "edit:1"))
		if _, err := fixture.db.ExecContext(fixture.ctx, `INSERT INTO local_event(event_id,network,account_id,portal_id,receiver_id,message_id,part_id,revision_id,sender_id,source_time,observed_at,text,reply_to_id,media_handle) VALUES('sibling-empty','whatsapp','owner','chat','owner','sibling','','','peer','2026-10-02T03:04:05.123Z','2026-10-02T03:04:05Z','x','','')`); err != nil {
			t.Fatal(err)
		}
		if _, err := fixture.db.ExecContext(fixture.ctx, `INSERT INTO local_event(event_id,network,account_id,portal_id,receiver_id,message_id,part_id,revision_id,sender_id,source_time,observed_at,text,reply_to_id,media_handle) VALUES('sibling-zero','whatsapp','owner','chat','owner','sibling','','0','peer','2026-10-02T03:04:05.123Z','2026-10-02T03:04:05Z','x','','')`); err != nil {
			t.Fatal(err)
		}
		_, err := fixture.store.ReadLocalContext(fixture.ctx, ContextNeighborsQuery{
			ContextScope: contextScope("owner", "chat", nil), Anchor: contextSource("anchor", &part, stringPointer("edit:1")), Direction: "after", Limit: 1,
		})
		if !errors.Is(err, ErrLocalContext) {
			t.Fatalf("sibling marker ambiguity error=%v", err)
		}
	})
}
