package readmodel

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	_ "github.com/mattn/go-sqlite3"
	"telephone.computer/connector-runtime/localmatrix"
)

type readModelFixture struct {
	ctx     context.Context
	writer  *sql.DB
	readers *sql.DB
	store   *localmatrix.Store
}

// Only the bridge columns the read model selects; the bridge owns the rest.
const bridgeTablesForTest = `
	CREATE TABLE portal (bridge_id TEXT NOT NULL, id TEXT NOT NULL, receiver TEXT NOT NULL, mxid TEXT,
		name TEXT NOT NULL, avatar_mxc TEXT NOT NULL, other_user_id TEXT,
		name_is_custom BOOLEAN NOT NULL DEFAULT false, room_type TEXT NOT NULL DEFAULT '',
		topic TEXT NOT NULL DEFAULT '', disappear_timer BIGINT,
		PRIMARY KEY (bridge_id, id, receiver));
	CREATE TABLE ghost (bridge_id TEXT NOT NULL, id TEXT NOT NULL,
		name TEXT NOT NULL, avatar_mxc TEXT NOT NULL, identifiers jsonb NOT NULL DEFAULT 'null',
		PRIMARY KEY (bridge_id, id));
	CREATE TABLE user_login (bridge_id TEXT NOT NULL, user_mxid TEXT NOT NULL, id TEXT NOT NULL,
		remote_name TEXT NOT NULL, remote_profile jsonb, PRIMARY KEY (bridge_id, id));
	CREATE TABLE message (bridge_id TEXT NOT NULL, id TEXT NOT NULL, part_id TEXT NOT NULL, room_receiver TEXT NOT NULL,
		sender_mxid TEXT NOT NULL DEFAULT '', PRIMARY KEY (bridge_id, room_receiver, id, part_id));
	CREATE TABLE reaction (bridge_id TEXT NOT NULL, message_id TEXT NOT NULL, message_part_id TEXT NOT NULL,
		sender_id TEXT NOT NULL, sender_mxid TEXT NOT NULL DEFAULT '', emoji_id TEXT NOT NULL, room_id TEXT NOT NULL,
		room_receiver TEXT NOT NULL, mxid TEXT NOT NULL, timestamp BIGINT NOT NULL, emoji TEXT NOT NULL,
		PRIMARY KEY (bridge_id, room_receiver, message_id, message_part_id, sender_id, emoji_id));`

// whatsmeowTablesForTest are the columns of whatsmeow's store (pinned
// v0.0.0-20260916100317) that the read model reads.
const whatsmeowTablesForTest = `
	CREATE TABLE whatsmeow_device (jid TEXT PRIMARY KEY);
	CREATE TABLE whatsmeow_contacts (our_jid TEXT, their_jid TEXT, first_name TEXT, full_name TEXT,
		push_name TEXT, business_name TEXT, redacted_phone TEXT, PRIMARY KEY (our_jid, their_jid));
	CREATE TABLE whatsmeow_lid_map (lid TEXT PRIMARY KEY, pn TEXT UNIQUE NOT NULL);`

func openReadModelFixture(t testing.TB) readModelFixture {
	t.Helper()
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "read-model.db")
	writer, err := sql.Open("sqlite3", (&url.URL{Scheme: "file", Path: path, RawQuery: "_foreign_keys=on&_journal_mode=WAL&_busy_timeout=5000"}).String())
	if err != nil {
		t.Fatal(err)
	}
	writer.SetMaxOpenConns(1)
	store, err := localmatrix.NewStore(ctx, writer)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := writer.ExecContext(ctx, bridgeTablesForTest); err != nil {
		t.Fatal(err)
	}
	readers, err := sql.Open("sqlite3", (&url.URL{Scheme: "file", Path: path, RawQuery: "mode=ro&_busy_timeout=5000&_query_only=true"}).String())
	if err != nil {
		t.Fatal(err)
	}
	readers.SetMaxOpenConns(4)
	t.Cleanup(func() {
		if err := errors.Join(readers.Close(), writer.Close()); err != nil {
			t.Error(err)
		}
	})
	return readModelFixture{ctx: ctx, writer: writer, readers: readers, store: store}
}

var baseTime = time.Date(2026, 10, 1, 8, 0, 0, 0, time.UTC)

// readNow is when the tests' reads happen: after every message they save.
var readNow = baseTime.Add(24 * time.Hour)

func (fixture readModelFixture) save(t testing.TB, message localmatrix.InboundMessage) int64 {
	t.Helper()
	if message.RevisionID == "" {
		message.RevisionID = "0"
	}
	message.ReceiverID = message.AccountID
	eventID, err := fixture.store.SaveInbound(fixture.ctx, message)
	if err != nil {
		t.Fatalf("save %s: %v", message.MessageID, err)
	}
	var sequence int64
	if err := fixture.writer.QueryRowContext(fixture.ctx, `SELECT sequence FROM local_event WHERE event_id=?`, eventID).Scan(&sequence); err != nil {
		t.Fatal(err)
	}
	return sequence
}

func whatsAppMessage(chat, id, sender, text string, minute int) localmatrix.InboundMessage {
	return localmatrix.InboundMessage{Network: "whatsapp", AccountID: "owner", PortalID: chat, MessageID: id,
		SenderID: sender, SourceTime: baseTime.Add(time.Duration(minute) * time.Minute), Text: text}
}

func timelineSequences(events []Event) []int64 {
	sequences := make([]int64, 0, len(events))
	for _, event := range events {
		sequences = append(sequences, event.Sequence)
	}
	return sequences
}

func TestReadTimelinePagesOneChatNewestFirstInTimeOrder(t *testing.T) {
	fixture := openReadModelFixture(t)
	var sequences []int64
	for index := range 5 {
		sequences = append(sequences, fixture.save(t, whatsAppMessage("chat-a", "a-"+strconv.Itoa(index), "peer", "text", index)))
		fixture.save(t, whatsAppMessage("chat-b", "b-"+strconv.Itoa(index), "peer", "other chat", index))
	}
	chatKey := localmatrix.ChatKey("whatsapp", "owner", "chat-a")
	var got []int64
	before := ""
	for pages := 0; ; pages++ {
		if pages > 3 {
			t.Fatal("timeline paging did not finish")
		}
		page, err := ReadTimeline(fixture.ctx, fixture.readers, TimelineQuery{Network: "whatsapp", ChatKey: chatKey, Before: before, Limit: 2})
		if err != nil || !page.Found {
			t.Fatalf("read timeline page: %+v, %v", page, err)
		}
		got = append(got, timelineSequences(page.Events)...)
		if !page.More {
			break
		}
		before = page.Events[len(page.Events)-1].Cursor()
	}
	want := []int64{sequences[4], sequences[3], sequences[2], sequences[1], sequences[0]}
	if fmtInts(got) != fmtInts(want) {
		t.Fatalf("timeline sequences %v, want %v", got, want)
	}
	missing, err := ReadTimeline(fixture.ctx, fixture.readers, TimelineQuery{Network: "whatsapp", ChatKey: strings.Repeat("0", 64), Limit: 10})
	if err != nil || missing.Found || len(missing.Events) != 0 || missing.More {
		t.Fatalf("unknown chat key read %+v, %v", missing, err)
	}
	if _, err := ReadTimeline(fixture.ctx, fixture.readers, TimelineQuery{Network: "whatsapp", ChatKey: chatKey}); !errors.Is(err, ErrInvalidQuery) {
		t.Fatalf("zero-limit timeline query returned %v", err)
	}
}

func TestReadTimelinePutsALateOlderMessageAtItsPlaceInTimeAcrossPages(t *testing.T) {
	fixture := openReadModelFixture(t)
	// Messages at minutes 10, 20, 30 and 40 arrive in order; then history delivers minute 5 and 25, and a removed one at 35.
	sequenceOf := map[int]int64{}
	for _, minute := range []int{10, 20, 30, 40} {
		sequenceOf[minute] = fixture.save(t, whatsAppMessage("chat-a", "m"+strconv.Itoa(minute), "peer", "text", minute))
	}
	for _, minute := range []int{5, 25, 35} {
		sequenceOf[minute] = fixture.save(t, whatsAppMessage("chat-a", "m"+strconv.Itoa(minute), "peer", "late", minute))
	}
	var removedEvent string
	if err := fixture.writer.QueryRowContext(fixture.ctx, `SELECT event_id FROM local_event WHERE sequence=?`, sequenceOf[35]).Scan(&removedEvent); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.store.SaveRemoval(fixture.ctx, localmatrix.InboundRemoval{Network: "whatsapp", AccountID: "owner", PortalID: "chat-a",
		ReceiverID: "owner", MessageID: "m35", MappedEventID: removedEvent}); err != nil {
		t.Fatal(err)
	}
	chatKey := localmatrix.ChatKey("whatsapp", "owner", "chat-a")
	var got []int
	before := ""
	for pages := 0; ; pages++ {
		if pages > 5 {
			t.Fatal("timeline paging did not finish")
		}
		page, err := ReadTimeline(fixture.ctx, fixture.readers, TimelineQuery{Network: "whatsapp", ChatKey: chatKey, Before: before, Limit: 2})
		if err != nil || !page.Found {
			t.Fatalf("read timeline page: %+v, %v", page, err)
		}
		for _, event := range page.Events {
			for minute, sequence := range sequenceOf {
				if sequence == event.Sequence {
					got = append(got, minute)
				}
			}
		}
		if !page.More {
			break
		}
		before = page.Events[len(page.Events)-1].Cursor()
	}
	if want := []int{40, 35, 30, 25, 20, 10, 5}; fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("timeline in time order = %v, want %v (late and removed messages in their places)", got, want)
	}
	if _, err := ReadTimeline(fixture.ctx, fixture.readers, TimelineQuery{Network: "whatsapp", ChatKey: chatKey, Before: "not a cursor", Limit: 2}); !errors.Is(err, ErrInvalidQuery) {
		t.Fatalf("a malformed cursor returned %v", err)
	}
}

func fmtInts(values []int64) string {
	parts := make([]string, 0, len(values))
	for _, value := range values {
		parts = append(parts, strconv.FormatInt(value, 10))
	}
	return "[" + strings.Join(parts, " ") + "]"
}

func TestReadTimelineFoldsEditsRemovalsRepliesAndMedia(t *testing.T) {
	fixture := openReadModelFixture(t)
	media := "mxc://" + localmatrix.ServerName + "/" + strings.Repeat("a", 48)
	first := whatsAppMessage("chat-a", "first", "peer", "with media", 0)
	first.MediaHandle, first.MediaKind = media, "voice"
	firstSequence := fixture.save(t, first)
	reply := whatsAppMessage("chat-a", "reply", "peer", "a reply", 1)
	reply.ReplyToID = "first"
	fixture.save(t, reply)
	removed := whatsAppMessage("chat-a", "removed", "peer", "gone soon", 2)
	removedSequence := fixture.save(t, removed)
	var removedEvent string
	if err := fixture.writer.QueryRowContext(fixture.ctx, `SELECT event_id FROM local_event WHERE sequence=?`, removedSequence).Scan(&removedEvent); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.store.SaveRemoval(fixture.ctx, localmatrix.InboundRemoval{Network: "whatsapp", AccountID: "owner", PortalID: "chat-a",
		ReceiverID: "owner", MessageID: "removed", MappedEventID: removedEvent}); err != nil {
		t.Fatal(err)
	}
	messenger := localmatrix.InboundMessage{Network: "facebook_messenger", AccountID: "owner", PortalID: "thread", MessageID: "edited",
		SenderID: "peer", SourceTime: baseTime, Text: "before edit"}
	fixture.save(t, messenger)
	messenger.RevisionID, messenger.Text, messenger.SourceTime = "messenger_ls_edit:1", "after edit", baseTime.Add(time.Minute)
	messenger.SourceEvidence = &localmatrix.SourceEditEvidence{Family: "messenger_ls_edit", Token: "1"}
	fixture.save(t, messenger)

	page, err := ReadTimeline(fixture.ctx, fixture.readers, TimelineQuery{Network: "whatsapp", ChatKey: localmatrix.ChatKey("whatsapp", "owner", "chat-a"), Limit: 10})
	if err != nil || len(page.Events) != 3 || page.More {
		t.Fatalf("timeline: %+v, %v", page, err)
	}
	gone, answer, original := page.Events[0], page.Events[1], page.Events[2]
	if !gone.Removed || gone.Text != "" || gone.Media != nil || gone.MediaKind != nil || gone.Edited {
		t.Fatalf("removed message kept content: %+v", gone)
	}
	if answer.ReplyTo == nil || answer.ReplyTo.MessageID != "first" || answer.ReplyTo.PartID != nil || answer.Text != "a reply" || answer.MediaKind != nil {
		t.Fatalf("reply was not linked: %+v", answer)
	}
	if original.Sequence != firstSequence || original.Media == nil || *original.Media != media || original.MediaKind == nil || *original.MediaKind != "voice" ||
		original.SentAt != "2026-10-01T08:00:00Z" || original.SenderID != "peer" {
		t.Fatalf("original message projection: %+v", original)
	}
	edited, err := ReadTimeline(fixture.ctx, fixture.readers, TimelineQuery{Network: "facebook_messenger", ChatKey: localmatrix.ChatKey("facebook_messenger", "owner", "thread"), Limit: 10})
	if err != nil || len(edited.Events) != 1 || !edited.Events[0].Edited || edited.Events[0].Text != "after edit" || edited.Events[0].SentAt != "2026-10-01T08:00:00Z" {
		t.Fatalf("edit did not fold into its message: %+v, %v", edited, err)
	}
}

func TestReadModelQueriesUseTheChatIndexes(t *testing.T) {
	fixture := openReadModelFixture(t)
	fixture.save(t, whatsAppMessage("chat-a", "a", "peer", "text", 0))
	plan := func(query string, args ...any) string {
		rows, err := fixture.readers.QueryContext(fixture.ctx, "EXPLAIN QUERY PLAN "+query, args...)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		var details []string
		for rows.Next() {
			var id, parent, unused int
			var detail string
			if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
				t.Fatal(err)
			}
			details = append(details, detail)
		}
		return strings.Join(details, "\n")
	}
	timeline := plan(`SELECT `+eventColumns+` FROM local_event AS e
		WHERE e.network = ? AND e.account_id = ? AND e.portal_id = ? AND e.receiver_id = ?
			AND e.sequence < ? AND e.revision_id IN ('', '0') ORDER BY e.sequence DESC LIMIT ?`,
		"whatsapp", "owner", "chat-a", "owner", 10, 10)
	// The page itself is never sorted; the edit lookup sorts only the few
	// rows of one message part, which it seeks by the part's key.
	page, _, _ := strings.Cut(timeline, "CORRELATED SCALAR SUBQUERY")
	if !strings.Contains(page, "USING INDEX local_event_chat_sequence") || strings.Contains(timeline, "SCAN e") ||
		strings.Contains(page, "TEMP B-TREE") || !strings.Contains(timeline, "SEARCH r USING INDEX sqlite_autoindex_local_event_2 "+
		"(network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=? AND part_id=?)") {
		t.Fatalf("timeline does not page through local_event_chat_sequence:\n%s", timeline)
	}
	chats := plan(chatOrder, "whatsapp", true, "", "", "", 10)
	if !strings.Contains(chats, "USING COVERING INDEX local_context_time_chat_order") ||
		!strings.Contains(chats, "SEARCH c USING INDEX sqlite_autoindex_local_chat_2 (network=?)") ||
		strings.Count(chats, "CORRELATED SCALAR SUBQUERY") != 1 || strings.Contains(chats, "SCAN t") || strings.Contains(chats, "SCAN e") {
		t.Fatalf("chat order does not seek each chat's newest message:\n%s", chats)
	}
}
