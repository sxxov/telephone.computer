package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/event"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/sensitive"
)

// testNetworks names testNetwork as its connector would, for the badge.
var testNetworks = map[string]string{testNetwork: "Test Network"}

// inboxChat is a chat of testNetwork's account as an inbox test writes it, keyed by formatInboxKey(id).
type inboxChat struct {
	id, kind, title, avatar string
	// messages are written in order, into this chat; the newest's time is the chat's last activity.
	messages []coredb.InsertMessageParams
	// deleted deletes every message for everyone once it is written, as DeletePart does.
	deleted                        bool
	unread                         int64
	pinned, archived, markedUnread bool
	// mutedUntil is when the chat's mute ends, worked out as the chat is written, or nil for no mute.
	mutedUntil func() time.Time
}

func formatInboxKey(id string) string { return canon.FormatChatKey(testNetwork, "account", id) }

// writeChats writes testNetwork's account, the people seedChat names, and the chats, in order.
func writeChats(chats ...inboxChat) func(*coredb.Queries) error {
	return func(q *coredb.Queries) error {
		ctx := context.Background()
		account, err := q.ReadAccount(ctx, coredb.ReadAccountParams{Network: testNetwork, LoginID: "account"})
		if err != nil {
			return err
		}
		if err := writePeople(
			coredb.SetPersonParams{Network: testNetwork, ID: "alice", Pn: "+60111", Name: "Alice"},
			coredb.SetPersonParams{Network: testNetwork, ID: "bob", Name: "Bobby"},
		)(q); err != nil {
			return err
		}
		for _, c := range chats {
			chat, err := q.UpsertChat(ctx, coredb.UpsertChatParams{Key: formatInboxKey(c.id), AccountID: account,
				Kind: c.kind, Title: c.title, Avatar: c.avatar, Capabilities: "{}"})
			if err != nil {
				return err
			}
			var newest int64
			for i, m := range c.messages {
				m.ChatID, m.SourceID = chat, sql.NullString{String: fmt.Sprint("m", i), Valid: true}
				if _, err := q.InsertMessage(ctx, m); err != nil {
					return err
				}
				if c.deleted {
					if err := q.DeletePart(ctx, coredb.DeletePartParams{ChatID: chat, SourceID: m.SourceID}); err != nil {
						return err
					}
				}
				newest = max(newest, m.SortTs)
			}
			if err := q.NoteMessages(ctx, coredb.NoteMessagesParams{ID: chat, Unread: c.unread,
				SortTs: newest}); err != nil {
				return err
			}
			if err := applyChatMarks(ctx, q, chat, c); err != nil {
				return err
			}
		}
		return nil
	}
}

func applyChatMarks(ctx context.Context, q *coredb.Queries, id int64, c inboxChat) error {
	if c.pinned {
		if err := q.PinChat(ctx, id); err != nil {
			return err
		}
	}
	if c.archived {
		if err := q.ArchiveChat(ctx, id); err != nil {
			return err
		}
	}
	if err := q.MarkChatUnread(ctx, coredb.MarkChatUnreadParams{ID: id, MarkedUnread: c.markedUnread}); err != nil {
		return err
	}
	if c.mutedUntil == nil {
		return nil
	}
	return q.MuteChat(ctx, coredb.MuteChatParams{ID: id, MutedUntil: c.mutedUntil().UnixMilli()})
}

// testInboxLimit is the limit of a list whose test cares for no page: more chats than any such test writes.
const testInboxLimit = 100

// observeInbox runs ObserveInbox with testNetworks, as observeUpdates does, asking for testInboxLimit chats.
func observeInbox(t testing.TB, s *Store,
	view corev1.InboxFilter) <-chan observed[*corev1.ObserveInboxResponse] {
	return observeInboxLimit(t, s, view, testInboxLimit)
}

// observeInboxLimit runs ObserveInbox with testNetworks, as observeUpdates does, asking for limit chats.
func observeInboxLimit(t testing.TB, s *Store, view corev1.InboxFilter,
	limit uint32) <-chan observed[*corev1.ObserveInboxResponse] {
	return observeUpdates(t, func(ctx context.Context, send func(*corev1.ObserveInboxResponse) error) error {
		return s.ObserveInbox(ctx, &corev1.ObserveInboxRequest{Filter: view, Limit: limit}, testNetworks, send)
	})
}

// describeInbox writes an inbox update's changes as describe does, naming each chat by its id among ids.
func describeInbox(update *corev1.ObserveInboxResponse, ids ...string) string {
	idOf := map[string]string{"": ""}
	for _, id := range ids {
		idOf[formatInboxKey(id)] = id
	}
	rowKeys := make([]string, len(update.GetRows()))
	for i, row := range update.GetRows() {
		rowKeys[i] = row.Key
	}
	return describeNamed(update.GetSnapshot(), rowKeys, update.GetChanges(), func(key string) string { return idOf[key] })
}

func TestTheListAndArchiveShowTheirChatsInOrder(t *testing.T) {
	t.Parallel()
	chats := []inboxChat{
		{id: "old", title: "Old", messages: []coredb.InsertMessageParams{makeMessage("bob", 1000, "a")}},
		{id: "new", title: "New", messages: []coredb.InsertMessageParams{makeMessage("bob", 5000, "b")}},
		{id: "pinned first", title: "P1", pinned: true,
			messages: []coredb.InsertMessageParams{makeMessage("bob", 2000, "c")}},
		// Pinned last, so above the chat pinned before it.
		{id: "pinned last", title: "P2", pinned: true},
		{id: "unread", kind: string(database.RoomTypeDM), title: "Bobby", unread: 2,
			messages: []coredb.InsertMessageParams{makeMessage("bob", 3000, "d")}},
		{id: "marked", kind: string(database.RoomTypeDM), title: "Alice", markedUnread: true,
			messages: []coredb.InsertMessageParams{makeMessage("alice", 4000, "e")}},
		{id: "archived", title: "Gone", archived: true, unread: 1,
			messages: []coredb.InsertMessageParams{makeMessage("bob", 6000, "f")}},
		{id: "quiet archive", kind: string(database.RoomTypeDM), title: "Quiet Archive", archived: true},
		{id: "community", kind: string(database.RoomTypeSpace), title: "Community"},
		// No message, so no time: after every chat with activity, and its row carries none.
		{id: "quiet", title: "Quiet"},
	}
	ids := make([]string, len(chats))
	for i, c := range chats {
		ids[i] = c.id
	}
	for name, tc := range map[string]struct {
		view corev1.InboxFilter
		want string
	}{
		"the list": {corev1.InboxFilter_INBOX_FILTER_ALL, "pinned last, pinned first, new, marked, unread, old, quiet"},
		"the default opens the list": {corev1.InboxFilter_INBOX_FILTER_UNSPECIFIED,
			"pinned last, pinned first, new, marked, unread, old, quiet"},
		"the archive": {corev1.InboxFilter_INBOX_FILTER_ARCHIVED, "archived, quiet archive"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := coreSQLite.Open(t)
				if err := s.Write(t.Context(), writeChats(chats...)); err != nil {
					t.Fatal(err)
				}
				snapshot, err := receiveNext(observeInbox(t, s, tc.view))
				if err != nil {
					t.Fatal(err)
				}
				got := strings.TrimPrefix(describeInbox(snapshot, ids...), "snapshot ")
				if want := strings.ReplaceAll(tc.want, ", ", " "); !snapshot.GetSnapshot() || got != want {
					t.Errorf("got %q (snapshot %v), want the snapshot %q", got, snapshot.GetSnapshot(), want)
				}
			})
		})
	}
}

const (
	delivered = corev1.MessageStatus_MESSAGE_STATUS_DELIVERED
	read      = corev1.MessageStatus_MESSAGE_STATUS_READ
	group     = corev1.ChatKind_CHAT_KIND_GROUP
	direct    = corev1.ChatKind_CHAT_KIND_DIRECT
)

// inboxRowCases are a chat each, and the one row the list holds of it but for what every row carries alike (its key,
// account, network and last activity) and its preview: of a message with its status and summary, whose kind is none
// where the summary names none, or with no summary, of none.
var inboxRowCases = map[string]struct {
	chat    inboxChat
	want    *corev1.InboxRow
	status  corev1.MessageStatus
	summary *corev1.MessageSummary
}{
	"a direct chat's text names no sender": {
		chat: inboxChat{kind: string(database.RoomTypeDM), title: "Bobby Tables",
			messages: []coredb.InsertMessageParams{makeMessage("bob", 1000, "hi")}},
		want:   &corev1.InboxRow{Title: "Bobby Tables", Initials: "BT", Kind: direct},
		status: delivered, summary: &corev1.MessageSummary{Text: "hi"}},
	"a group's text names its sender": {
		chat:   inboxChat{title: "Team", messages: []coredb.InsertMessageParams{makeMessage("bob", 1000, "hi")}},
		want:   &corev1.InboxRow{Title: "Team", Initials: "T", Kind: group},
		status: delivered, summary: &corev1.MessageSummary{SenderName: "Bobby", Text: "hi"}},
	"your own message names no sender and carries its ticks": {
		chat: inboxChat{title: "Team", messages: []coredb.InsertMessageParams{func() coredb.InsertMessageParams {
			m := makeMessage("me", 1000, "mine")
			m.Status = read
			return m
		}()}},
		want:   &corev1.InboxRow{Title: "Team", Initials: "T", Kind: group},
		status: read, summary: &corev1.MessageSummary{FromMe: true, Text: "mine"}},
	"the newest of several messages": {
		chat: inboxChat{title: "Team", messages: []coredb.InsertMessageParams{makeMessage("bob", 2000, "newer"),
			makeMessage("alice", 1000, "older")}},
		want:   &corev1.InboxRow{Title: "Team", Initials: "T", Kind: group},
		status: delivered, summary: &corev1.MessageSummary{SenderName: "Bobby", Text: "newer"}},
	"a chat with no message": {
		chat: inboxChat{title: "Quiet"},
		want: &corev1.InboxRow{Title: "Quiet", Initials: "Q", Kind: group}},
	"a title with no letter has no initials": {
		chat: inboxChat{kind: string(database.RoomTypeDM), title: "+60 12-345 6789"},
		want: &corev1.InboxRow{Title: "+60 12-345 6789", Kind: direct}},
	"a message deleted for everyone": {
		chat: inboxChat{title: "Team", deleted: true,
			messages: []coredb.InsertMessageParams{makeMessage("bob", 1000, "look")}},
		want:   &corev1.InboxRow{Title: "Team", Initials: "T", Kind: group},
		status: delivered, summary: &corev1.MessageSummary{SenderName: "Bobby", Deleted: true}},
	"a message you deleted": {
		chat: inboxChat{kind: string(database.RoomTypeDM), title: "Bobby", deleted: true,
			messages: []coredb.InsertMessageParams{makeMessage("me", 1000, "oops")}},
		want:   &corev1.InboxRow{Title: "Bobby", Initials: "B", Kind: direct},
		status: corev1.MessageStatus_MESSAGE_STATUS_PENDING, summary: &corev1.MessageSummary{FromMe: true, Deleted: true}},
	"unread, marked unread and pinned": {
		chat: inboxChat{title: "Team", unread: 3, markedUnread: true, pinned: true},
		want: &corev1.InboxRow{Title: "Team", Initials: "T", Kind: group, Unread: 3, MarkedUnread: true, Pinned: true}},
	"muted for eight hours": {
		chat: inboxChat{title: "Team", mutedUntil: deriveMuteEnd(8 * time.Hour)},
		want: &corev1.InboxRow{Title: "Team", Initials: "T", Kind: group, Muted: true}},
	"muted for good": {
		chat: inboxChat{title: "Team", mutedUntil: func() time.Time { return event.MutedForever }},
		want: &corev1.InboxRow{Title: "Team", Initials: "T", Kind: group, Muted: true}},
}

func TestEachInboxRowCarriesWhatItsCellDraws(t *testing.T) {
	t.Parallel()
	for name, tc := range inboxRowCases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := coreSQLite.Open(t)
				tc.chat.id = "chat"
				if err := s.Write(t.Context(), writeChats(tc.chat)); err != nil {
					t.Fatal(err)
				}
				snapshot, err := receiveNext(observeInbox(t, s, corev1.InboxFilter_INBOX_FILTER_ALL))
				if err != nil {
					t.Fatal(err)
				}
				want := proto.CloneOf(tc.want)
				want.Key, want.AccountKey = formatInboxKey("chat"), canon.FormatAccountKey(testNetwork, "account")
				want.NetworkName = "Test Network"
				want.Preview = &corev1.InboxPreview{Preview: &corev1.InboxPreview_Empty_{Empty: &corev1.InboxPreview_Empty{}}}
				if summary := proto.CloneOf(tc.summary); summary != nil {
					if summary.MediaKind == corev1.MediaKind_MEDIA_KIND_UNSPECIFIED {
						summary.MediaKind = corev1.MediaKind_MEDIA_KIND_NONE
					}
					want.Preview.Preview = &corev1.InboxPreview_Message_{Message: &corev1.InboxPreview_Message{
						Summary: summary, Status: tc.status}}
				}
				if len(tc.chat.messages) > 0 {
					newest := slices.MaxFunc(tc.chat.messages, func(a, b coredb.InsertMessageParams) int {
						return int(a.SortTs - b.SortTs)
					})
					want.LastActivityAt = timestamppb.New(time.UnixMilli(newest.SortTs))
				}
				if rows := snapshot.GetRows(); len(rows) != 1 || !proto.Equal(rows[0], want) {
					t.Errorf("got the rows %v, want %v", rows, want)
				}
			})
		})
	}
}

// deriveMuteEnd returns a mute's end, d after the chat is written.
func deriveMuteEnd(d time.Duration) func() time.Time {
	return func() time.Time { return time.Now().Add(d) }
}

// A part whose media does not decode ends the list with errMediaJSON, which the app is given, and never with the
// decoder's own words, which may quote the media's file name or a contact's name.
func TestAPartWhoseMediaDoesNotDecodeEndsTheListWithoutItsContent(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		m := makeMessage("bob", 1000, "")
		m.MediaJson = `{"msgtype":"m.file","filename":"` + sink.Sentinel
		if err := s.Write(t.Context(), writeChats(inboxChat{id: "chat", title: "Team",
			messages: []coredb.InsertMessageParams{m}})); err != nil {
			t.Fatal(err)
		}
		_, err := receiveNext(observeInbox(t, s, corev1.InboxFilter_INBOX_FILTER_ALL))
		if form, holds := sink.FindSentinel(fmt.Sprint(err)); !errors.Is(err, errMediaJSON) || holds ||
			!strings.Contains(err.Error(), sensitive.Redacted) {
			t.Errorf("the list ended with %v (content %s: %t), want errMediaJSON with the decoder's error redacted", err,
				form, holds)
		}
	})
}

func TestATimedMuteEndsInTheListWithNoWrite(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		muted := time.Now()
		if err := s.Write(t.Context(),
			writeChats(inboxChat{id: "short", title: "Short", mutedUntil: deriveMuteEnd(time.Hour)},
				inboxChat{id: "long", title: "Long", mutedUntil: deriveMuteEnd(8 * time.Hour)})); err != nil {
			t.Fatal(err)
		}
		updates := observeInbox(t, s, corev1.InboxFilter_INBOX_FILTER_ALL)
		snapshot, err := receiveNext(updates)
		if err != nil || !slices.EqualFunc(snapshot.GetRows(), []bool{true, true},
			func(row *corev1.InboxRow, muted bool) bool { return row.Muted == muted }) {
			t.Fatalf("snapshot %v (%v), want both chats muted", snapshot.GetRows(), err)
		}
		for _, step := range []struct {
			ends time.Duration
			want string
		}{{time.Hour, "update short"}, {8 * time.Hour, "update long"}} {
			time.Sleep(time.Until(muted.Add(step.ends)))
			update, err := receiveNext(updates)
			if got := describeInbox(update, "short", "long"); err != nil || got != step.want ||
				update.GetRows()[0].Muted || !time.Now().Equal(muted.Add(step.ends)) {
				t.Errorf("at %v: got %q (%v) at %v, want %q, unmuted", step.ends, got, err, time.Since(muted), step.want)
			}
		}
		if update, err := receiveNext(updates); !errors.Is(err, errNoUpdate) {
			t.Errorf("got %q (%v) once every mute ended, want nothing until a write",
				describeInbox(update, "short", "long"), err)
		}
	})
}

func TestANewMessageTakesItsChatToTheTopOfTheList(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), writeChats(
			inboxChat{id: "a", title: "A", messages: []coredb.InsertMessageParams{makeMessage("bob", 3000, "first")}},
			inboxChat{id: "b", title: "B", messages: []coredb.InsertMessageParams{makeMessage("bob", 2000, "second")}},
			inboxChat{id: "c", title: "C", messages: []coredb.InsertMessageParams{makeMessage("bob", 1000, "third")}},
		)); err != nil {
			t.Fatal(err)
		}
		updates := observeInbox(t, s, corev1.InboxFilter_INBOX_FILTER_ALL)
		if snapshot, err := receiveNext(updates); err != nil || describeInbox(snapshot, "a", "b", "c") != "snapshot a b c" {
			t.Fatalf("got %q (%v), want the snapshot a b c", describeInbox(snapshot, "a", "b", "c"), err)
		}
		if err := s.Write(t.Context(), func(q *coredb.Queries) error {
			chat, err := q.LoadChat(context.Background(), formatInboxKey("c"))
			if err != nil {
				return err
			}
			m := makeMessage("alice", 4000, "newest")
			m.ChatID = chat.ID
			if _, err := q.InsertMessage(context.Background(), m); err != nil {
				return err
			}
			return q.NoteMessages(context.Background(), coredb.NoteMessagesParams{ID: chat.ID, Unread: 1, SortTs: 4000})
		}); err != nil {
			t.Fatal(err)
		}
		update, err := receiveNext(updates)
		if want := `move c after "", update c`; err != nil || describeInbox(update, "a", "b", "c") != want {
			t.Fatalf("got %q (%v), want %q", describeInbox(update, "a", "b", "c"), err, want)
		}
		row := update.GetRows()[0]
		if summary := row.GetPreview().GetMessage().GetSummary(); row.Unread != 1 || summary.GetText() != "newest" ||
			summary.GetSenderName() != "Alice" {
			t.Errorf("c's row %v, want one unread and Alice's newest message", row)
		}
	})
}

// BenchmarkInboxOfManyChats reads the first snapshot of a list of one page of chats (count.inboxPage) and of 3000,
// out of 3100 that each hold their newest message among many: what the chat list waits for before its first frame, and
// what each commit costs it.
func BenchmarkInboxOfManyChats(b *testing.B) {
	s := coreSQLite.Open(b)
	chats := make([]inboxChat, 3100)
	for i := range chats {
		messages := make([]coredb.InsertMessageParams, 100)
		for j := range messages {
			messages[j] = makeMessage([]string{"alice", "bob", "me"}[j%3], int64(i*1000+j), fmt.Sprint("message ", j))
		}
		chats[i] = inboxChat{id: fmt.Sprint(i), title: fmt.Sprint("Chat ", i), messages: messages}
	}
	if err := s.Write(context.Background(), writeChats(chats...)); err != nil {
		b.Fatal(err)
	}
	stop := errors.New("the first update arrived")
	for name, limit := range map[string]uint32{"one page": 500, "3000 chats": 3000} {
		b.Run(name, func(b *testing.B) {
			for b.Loop() {
				err := s.ObserveInbox(context.Background(), &corev1.ObserveInboxRequest{Limit: limit}, testNetworks,
					func(response *corev1.ObserveInboxResponse) error {
						if len(response.Rows) != int(limit) {
							return fmt.Errorf("the first update has %d rows, want %d", len(response.Rows), limit)
						}
						return stop
					})
				if !errors.Is(err, stop) {
					b.Fatal(err)
				}
			}
		})
	}
}

func TestAListOfThousandsOfChatsHoldsTheFirstOnesItsLimitNamesInOrder(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		// Chat i's one message is its newest, so the list runs from the last chat to the first.
		chats := make([]inboxChat, 3000)
		for i := range chats {
			chats[i] = inboxChat{id: fmt.Sprint(i), title: fmt.Sprint("Chat ", i),
				messages: []coredb.InsertMessageParams{makeMessage("bob", int64(1000+i), "hi")}}
		}
		if err := s.Write(t.Context(), writeChats(chats...)); err != nil {
			t.Fatal(err)
		}
		keysAt := func(limit uint32) []string {
			snapshot, err := receiveNext(observeInboxLimit(t, s, corev1.InboxFilter_INBOX_FILTER_ALL, limit))
			if err != nil {
				t.Fatal(err)
			}
			keys := make([]string, len(snapshot.GetRows()))
			for i, row := range snapshot.GetRows() {
				keys[i] = row.Key
			}
			return keys
		}
		const pageChats, grownChats = 500, 1200
		page, grown := keysAt(pageChats), keysAt(grownChats)
		if len(page) != pageChats || len(grown) != grownChats || !slices.Equal(grown[:pageChats], page) {
			t.Fatalf("a page holds %d chats and a grown list %d, the first %d of it the page's; want %d, %d and its first %d the page's",
				len(page), len(grown), min(len(grown), pageChats), pageChats, grownChats, pageChats)
		}
		for i, key := range grown {
			if want := formatInboxKey(fmt.Sprint(2999 - i)); key != want {
				t.Fatalf("the grown list's chat %d is %s, want %s", i, key, want)
			}
		}
		if all := keysAt(5000); len(all) != 3000 {
			t.Errorf("a limit past the list holds %d chats, want all 3000", len(all))
		}
	})
}

func TestTheArchiveCountsItsChatsAndTheUnreadOnesAsTheyChange(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), writeChats(
			inboxChat{id: "a", title: "A", messages: []coredb.InsertMessageParams{makeMessage("bob", 1000, "first")}},
			inboxChat{id: "b", title: "B", unread: 2,
				messages: []coredb.InsertMessageParams{makeMessage("bob", 2000, "second")}},
			inboxChat{id: "community", kind: string(database.RoomTypeSpace), title: "Community", archived: true,
				unread: 1},
		)); err != nil {
			t.Fatal(err)
		}
		updates := observeUpdates(t, s.ObserveInboxCounts)
		expectCounts := func(step string, chats, unread uint32) {
			update, err := receiveNext(updates)
			if err != nil {
				t.Fatalf("%s: %v", step, err)
			}
			row := update.GetRows()[0]
			if row.GetKey() != archiveCountKey || row.GetView().GetArchive() == nil || row.Chats != chats ||
				row.UnreadChats != unread {
				t.Errorf("%s: got %v, want the archive with %d chats and %d unread", step, row, chats, unread)
			}
		}
		change := func(step string, write func(q *coredb.Queries, a, b int64) error, chats, unread uint32) {
			if err := s.Write(t.Context(), func(q *coredb.Queries) error {
				a, err := q.LoadChat(context.Background(), formatInboxKey("a"))
				if err != nil {
					return err
				}
				b, err := q.LoadChat(context.Background(), formatInboxKey("b"))
				if err != nil {
					return err
				}
				return write(q, a.ID, b.ID)
			}); err != nil {
				t.Fatalf("%s: %v", step, err)
			}
			expectCounts(step, chats, unread)
		}
		if snapshot, err := receiveNext(updates); err != nil || !snapshot.GetSnapshot() ||
			len(snapshot.GetRows()) != 1 || snapshot.GetRows()[0].GetView().GetArchive() == nil ||
			snapshot.GetRows()[0].Chats != 0 || snapshot.GetRows()[0].UnreadChats != 0 {
			t.Fatalf("got %v (%v), want a snapshot of the empty archive, which keeps its row", snapshot, err)
		}
		change("archive a read chat", func(q *coredb.Queries, a, _ int64) error {
			return q.ArchiveChat(context.Background(), a)
		}, 1, 0)
		change("archive a chat with unread messages", func(q *coredb.Queries, _, b int64) error {
			return q.ArchiveChat(context.Background(), b)
		}, 2, 1)
		change("read it", func(q *coredb.Queries, _, b int64) error {
			return q.ReadChat(context.Background(), coredb.ReadChatParams{ID: b})
		}, 2, 0)
		change("mark a chat unread", func(q *coredb.Queries, a, _ int64) error {
			return q.MarkChatUnread(context.Background(), coredb.MarkChatUnreadParams{ID: a, MarkedUnread: true})
		}, 2, 1)
		change("clear the mark", func(q *coredb.Queries, a, _ int64) error {
			return q.MarkChatUnread(context.Background(), coredb.MarkChatUnreadParams{ID: a})
		}, 2, 0)
		change("a message arrives in an archived chat", func(q *coredb.Queries, a, _ int64) error {
			return q.NoteMessages(context.Background(), coredb.NoteMessagesParams{ID: a, Unread: 1, SortTs: 3000})
		}, 2, 1)
		change("unarchive the chat with the unread message", func(q *coredb.Queries, a, _ int64) error {
			return q.UntagChat(context.Background(), a)
		}, 1, 0)
		change("unarchive the last", func(q *coredb.Queries, _, b int64) error {
			return q.UntagChat(context.Background(), b)
		}, 0, 0)
	})
}
