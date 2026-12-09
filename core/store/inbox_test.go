package store

import (
	"cmp"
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
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/sensitive"
)

// testNetworks names testNetwork as its connector would, for the badge.
var testNetworks = map[string]string{testNetwork: "Test Network"}

// inboxChat is a chat of testNetwork's account as an inbox test writes it, keyed by formatInboxKey(id).
type inboxChat struct {
	id, kind, title, avatar string
	// features is the chat's stored room features, as JSON, or "" for none stated.
	features string
	// membership is the user's membership of the chat's room, or "" for the room that states none; messageLevel and
	// ownLevel are the level a message needs there and the user's own.
	membership             string
	messageLevel, ownLevel int64
	// messages are written in order, into this chat; the newest's time is the chat's last activity.
	messages []coredb.InsertMessageParams
	// deleted deletes every message for everyone once it is written, as MarkPartDeleted does.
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
				Kind: c.kind, Title: c.title, Avatar: c.avatar,
				Capabilities: cmp.Or(c.features, "{}")})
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
					if err := q.MarkPartDeleted(ctx, coredb.MarkPartDeletedParams{ChatID: chat, SourceID: m.SourceID}); err != nil {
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
			if err := applyChatRules(ctx, q, chat, c); err != nil {
				return err
			}
		}
		return nil
	}
}

func applyChatRules(ctx context.Context, q *coredb.Queries, id int64, c inboxChat) error {
	if c.membership != "" {
		if err := q.SetChatMembership(ctx, coredb.SetChatMembershipParams{ID: id, Membership: c.membership}); err != nil {
			return err
		}
	}
	if c.messageLevel == 0 && c.ownLevel == 0 {
		return nil
	}
	return q.SetChatPowerLevels(ctx, coredb.SetChatPowerLevelsParams{ID: id, PowerLevels: "{}",
		MessageLevel: c.messageLevel, OwnLevel: c.ownLevel})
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

// readInboxSnapshot reads the main list's first snapshot as a screen that just opened would.
func readInboxSnapshot(t *testing.T, s *Store) *corev1.ObserveInboxResponse {
	snapshot, err := receiveNext(observeInbox(t, s, corev1.InboxFilter_INBOX_FILTER_ALL))
	if err != nil {
		t.Fatal(err)
	}
	return snapshot
}

// writeInboxDraft keeps text as a chat's draft at revision, as the composer does.
func writeInboxDraft(t *testing.T, s *Store, id, text string, revision uint64) {
	if kept, err := s.SetDraft(t.Context(), &corev1.SetDraftRequest{ChatKey: formatInboxKey(id), Text: text,
		Revision: revision}); err != nil || !kept {
		t.Fatalf("writing %s's draft: kept %t (%v), want it kept", id, kept, err)
	}
}

// findInboxRow returns the row of chat id in snapshot.
func findInboxRow(t *testing.T, snapshot *corev1.ObserveInboxResponse, id string) *corev1.InboxRow {
	for _, row := range snapshot.GetRows() {
		if row.GetKey() == formatInboxKey(id) {
			return row
		}
	}
	t.Fatalf("the list holds no chat %s", id)
	return nil
}

// A draft is the chat's preview and sets its time and place by when it was saved, among the unpinned chats alone; no
// chat is written, so clearing the draft puts back the preview, the time and the place. A chat with no message keeps
// its own second line and takes the draft's time and place, and a draft older than the chat's newest activity moves
// nothing.
func TestADraftIsAChatsPreviewTimeAndPlaceUntilItIsCleared(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		inAnHour := time.Now().Add(time.Hour).UnixMilli()
		if err := s.Write(t.Context(), writeChats(
			inboxChat{id: "pinned", title: "Pinned", pinned: true,
				messages: []coredb.InsertMessageParams{makeMessage("bob", 1000, "p")}},
			inboxChat{id: "newest", title: "Newest", messages: []coredb.InsertMessageParams{makeMessage("bob", 5000, "n")}},
			inboxChat{id: "older", title: "Older", messages: []coredb.InsertMessageParams{makeMessage("bob", 2000, "o")}},
			inboxChat{id: "ahead", title: "Ahead",
				messages: []coredb.InsertMessageParams{makeMessage("bob", inAnHour, "a")}},
			inboxChat{id: "quiet", title: "Quiet"},
		)); err != nil {
			t.Fatal(err)
		}
		ids := []string{"pinned", "newest", "older", "ahead", "quiet"}
		order := func(snapshot *corev1.ObserveInboxResponse) string { return describeInbox(snapshot, ids...) }
		before := readInboxSnapshot(t, s)
		if got, want := order(before), "snapshot pinned ahead newest older quiet"; got != want {
			t.Fatalf("before any draft: got %q, want %q", got, want)
		}
		draftedAt := time.Now()
		for _, id := range []string{"older", "quiet", "pinned", "ahead"} {
			writeInboxDraft(t, s, id, sink.Sentinel+id, 1)
		}
		during := readInboxSnapshot(t, s)
		// The ahead chat's newest message is later than its draft, so it keeps its time and its place among the rest.
		if got, want := order(during), "snapshot pinned ahead quiet older newest"; got != want {
			t.Errorf("with drafts: got %q, want %q", got, want)
		}
		for id, want := range map[string]struct {
			draft bool
			at    time.Time
		}{
			"older":  {true, draftedAt},
			"pinned": {true, draftedAt},
			"ahead":  {true, time.UnixMilli(inAnHour)},
			"quiet":  {false, draftedAt},
		} {
			row := findInboxRow(t, during, id)
			if got := row.GetPreview().GetDraft().GetText(); want.draft && got != sink.Sentinel+id {
				t.Errorf("%s: the preview's draft text matches %t, want its draft", id, got == sink.Sentinel+id)
			}
			if !want.draft && row.GetPreview().GetEmpty() == nil {
				t.Errorf("%s: preview %v, want the quiet chat to keep its own", id, row.GetPreview())
			}
			if got := row.GetLastActivityAt().AsTime(); !got.Equal(want.at.Truncate(time.Millisecond)) {
				t.Errorf("%s: time %v, want %v", id, got, want.at)
			}
		}
		for _, id := range []string{"older", "quiet", "pinned", "ahead"} {
			writeInboxDraft(t, s, id, "", 2)
		}
		after := readInboxSnapshot(t, s)
		if got := order(after); got != order(before) {
			t.Errorf("after the drafts were cleared: got %q, want %q", got, order(before))
		}
		for _, id := range ids {
			if got, want := findInboxRow(t, after, id), findInboxRow(t, before, id); !proto.Equal(got, want) {
				t.Errorf("%s: row %v after its draft was cleared, want %v", id, got, want)
			}
		}
	})
}

// The open list changes when a draft is written or cleared, with no other write.
func TestAnOpenListMovesAChatWhenItsDraftIsWrittenAndCleared(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), writeChats(
			inboxChat{id: "a", title: "A", messages: []coredb.InsertMessageParams{makeMessage("bob", 2000, "a")}},
			inboxChat{id: "b", title: "B", messages: []coredb.InsertMessageParams{makeMessage("bob", 1000, "b")}},
		)); err != nil {
			t.Fatal(err)
		}
		updates := observeInbox(t, s, corev1.InboxFilter_INBOX_FILTER_ALL)
		if snapshot, err := receiveNext(updates); err != nil || describeInbox(snapshot, "a", "b") != "snapshot a b" {
			t.Fatalf("got %q (%v), want the snapshot a b", describeInbox(snapshot, "a", "b"), err)
		}
		for i, want := range []string{`update b, move a after "b"`, `move b after "a", update b`} {
			writeInboxDraft(t, s, "b", []string{sink.Sentinel, ""}[i], uint64(i+1))
			update, err := receiveNext(updates)
			if err != nil || describeInbox(update, "a", "b") != want {
				t.Fatalf("write %d: got %q (%v), want %q", i+1, describeInbox(update, "a", "b"), err, want)
			}
		}
	})
}

// A draft that replies to a message and holds no text has nothing to preview, and the chat stays where it was.
func TestADraftWithNoTextLeavesItsRowAsItWas(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), writeChats(
			inboxChat{id: "a", title: "A", messages: []coredb.InsertMessageParams{makeMessage("bob", 2000, "a")}},
			inboxChat{id: "b", title: "B", messages: []coredb.InsertMessageParams{makeMessage("bob", 1000, "b")}},
		)); err != nil {
			t.Fatal(err)
		}
		before := readInboxSnapshot(t, s)
		if kept, err := s.SetDraft(t.Context(), &corev1.SetDraftRequest{ChatKey: formatInboxKey("b"),
			ReplyToKey: "row", Revision: 1}); err != nil || !kept {
			t.Fatalf("kept %t (%v), want the reply kept", kept, err)
		}
		after := readInboxSnapshot(t, s)
		if !proto.Equal(before, after) {
			t.Errorf("a reply with no text changed the list: got %v, want %v", after, before)
		}
	})
}

// BenchmarkInboxOfManyChats reads the first snapshot of a list of one page of chats (count.inboxPage) and of 3000,
// out of 3100 that each hold their newest message among many: what the chat list waits for before its first frame, and
// what each commit costs it. It reads 1000 of them as All and as a Space that names those 1000 one by one, which the
// Space's list may not read in more than twice the time, and counts that Space's chats as the pills do.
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
	// A Space's chats are assigned as a chat registers them, so up to a request's worth.
	const spaceChats = apiv1.RegisterChatsRequest_ChatsMaxItems
	spaceKeys := make([]string, spaceChats)
	for i := range spaceKeys {
		spaceKeys[i] = formatInboxKey(fmt.Sprint(i * 3))
	}
	writeHeldSpaces(b, s, &apiv1.Space{Id: "work", Name: "Work", Chats: spaceKeys})
	stop := errors.New("the first update arrived")
	for name, req := range map[string]*corev1.ObserveInboxRequest{
		"one page":              {Limit: 500},
		"3000 chats":            {Limit: 3000},
		"1000 chats":            {Limit: 1000},
		"1000 chats of a Space": {Limit: spaceChats, SpaceKey: "work"},
	} {
		b.Run(name, func(b *testing.B) {
			for b.Loop() {
				err := s.ObserveInbox(context.Background(), req, testNetworks,
					func(response *corev1.ObserveInboxResponse) error {
						if len(response.Rows) != int(req.Limit) {
							return fmt.Errorf("the first update has %d rows, want %d", len(response.Rows), req.Limit)
						}
						return stop
					})
				if !errors.Is(err, stop) {
					b.Fatal(err)
				}
			}
		})
	}
	b.Run("the counts with a Space of 1000 chats", func(b *testing.B) {
		for b.Loop() {
			err := s.ObserveInboxCounts(context.Background(), func(response *corev1.ObserveInboxCountsResponse) error {
				if len(response.Rows) != 2 || response.Rows[1].Chats != spaceChats {
					return fmt.Errorf("the first update is %v, want the archive's row and a Space of 1000 chats", response.Rows)
				}
				return stop
			})
			if !errors.Is(err, stop) {
				b.Fatal(err)
			}
		}
	})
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

// writeHeldSpaces holds a state of the server that puts the caller in spaces, as the phone's next read of it does.
func writeHeldSpaces(t testing.TB, s *Store, spaces ...*apiv1.Space) {
	state, err := proto.Marshal(&apiv1.GetStateResponse{Spaces: spaces})
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Write(context.Background(), func(q *coredb.Queries) error {
		return q.SetServerState(context.Background(), coredb.SetServerStateParams{Etag: `"1"`, State: state})
	}); err != nil {
		t.Fatal(err)
	}
}

// observeSpace runs ObserveInbox for the list of the Space keyed spaceKey, with testNetworks.
func observeSpace(t testing.TB, s *Store, spaceKey string) <-chan observed[*corev1.ObserveInboxResponse] {
	return observeUpdates(t, func(ctx context.Context, send func(*corev1.ObserveInboxResponse) error) error {
		return s.ObserveInbox(ctx, &corev1.ObserveInboxRequest{Filter: corev1.InboxFilter_INBOX_FILTER_ALL,
			Limit: testInboxLimit, SpaceKey: spaceKey}, testNetworks, send)
	})
}

func TestASpacesListHoldsItsChatsInTheListsOrderAndFollowsTheStatesAssignments(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), writeChats(
			inboxChat{id: "old", title: "Old", messages: []coredb.InsertMessageParams{makeMessage("bob", 1000, "a")}},
			inboxChat{id: "new", title: "New", messages: []coredb.InsertMessageParams{makeMessage("bob", 3000, "b")}},
			inboxChat{id: "middle", title: "Middle", messages: []coredb.InsertMessageParams{makeMessage("bob", 2000, "c")}},
			inboxChat{id: "pinned", title: "Pinned", pinned: true,
				messages: []coredb.InsertMessageParams{makeMessage("bob", 500, "d")}},
			inboxChat{id: "archived", title: "Archived", archived: true,
				messages: []coredb.InsertMessageParams{makeMessage("bob", 4000, "e")}},
			inboxChat{id: "outside", title: "Outside", messages: []coredb.InsertMessageParams{makeMessage("bob", 5000, "f")}},
		)); err != nil {
			t.Fatal(err)
		}
		ids := []string{"old", "new", "middle", "pinned", "archived", "outside"}
		writeHeldSpaces(t, s,
			&apiv1.Space{Id: "work", Name: "Work", Chats: []string{formatInboxKey("old"), formatInboxKey("new"),
				formatInboxKey("pinned"), formatInboxKey("archived")}},
			&apiv1.Space{Id: "family", Name: "Family", Chats: []string{formatInboxKey("new"), formatInboxKey("middle")}})
		work := observeSpace(t, s, "work")
		family := observeSpace(t, s, "family")
		for name, tc := range map[string]struct {
			updates <-chan observed[*corev1.ObserveInboxResponse]
			want    string
		}{
			"work holds its chats, the pinned first, and not its archived one": {work, "snapshot pinned new old"},
			"family holds its chats, a chat in two Spaces among them":          {family, "snapshot new middle"},
		} {
			snapshot, err := receiveNext(tc.updates)
			if got := describeInbox(snapshot, ids...); err != nil || got != tc.want {
				t.Fatalf("%s: got %q (%v), want %q", name, got, err, tc.want)
			}
		}
		if snapshot, err := receiveNext(observeSpace(t, s, "gone")); err != nil || !snapshot.GetSnapshot() ||
			len(snapshot.GetRows()) != 0 {
			t.Errorf("a Space the state does not name: got %v (%v), want an empty snapshot", snapshot, err)
		}
		// The state unassigns "new" from Work, so the next update takes it out of Work's list alone.
		writeHeldSpaces(t, s,
			&apiv1.Space{Id: "work", Name: "Work", Chats: []string{formatInboxKey("old"), formatInboxKey("pinned")}},
			&apiv1.Space{Id: "family", Name: "Family", Chats: []string{formatInboxKey("new"), formatInboxKey("middle")}})
		update, err := receiveNext(work)
		if got := describeInbox(update, ids...); err != nil || got != "remove new" {
			t.Errorf("work after the unassignment: got %q (%v), want %q", got, err, "remove new")
		}
	})
}

func TestEachSpacesCountFollowsItsChatsReadsAndArrivals(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), writeChats(
			inboxChat{id: "a", title: "A", unread: 2,
				messages: []coredb.InsertMessageParams{makeMessage("bob", 1000, "first")}},
			inboxChat{id: "b", title: "B", messages: []coredb.InsertMessageParams{makeMessage("bob", 2000, "second")}},
			inboxChat{id: "c", title: "C", markedUnread: true,
				messages: []coredb.InsertMessageParams{makeMessage("bob", 3000, "third")}},
			inboxChat{id: "archived", title: "Archived", archived: true, unread: 1,
				messages: []coredb.InsertMessageParams{makeMessage("bob", 4000, "fourth")}},
		)); err != nil {
			t.Fatal(err)
		}
		writeHeldSpaces(t, s,
			&apiv1.Space{Id: "work", Name: "Work", Chats: []string{formatInboxKey("a"), formatInboxKey("b"),
				formatInboxKey("archived")}},
			&apiv1.Space{Id: "family", Name: "Family", Chats: []string{formatInboxKey("b"), formatInboxKey("c")}})
		updates := observeUpdates(t, s.ObserveInboxCounts)
		describeCounts := func(update *corev1.ObserveInboxCountsResponse) string {
			rows := make([]string, len(update.GetRows()))
			for i, row := range update.GetRows() {
				view := "archive"
				if space := row.GetView().GetSpace(); space != nil {
					view = space.Name
				}
				rows[i] = fmt.Sprintf("%s %s %d/%d", row.Key, view, row.Chats, row.UnreadChats)
			}
			return strings.Join(rows, ", ")
		}
		expect := func(step, want string) {
			update, err := receiveNext(updates)
			if got := describeCounts(update); err != nil || got != want {
				t.Fatalf("%s: got %q (%v), want %q", step, got, err, want)
			}
		}
		change := func(step, want string, write func(q *coredb.Queries, a, b int64) error) {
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
			expect(step, want)
		}
		// Work's archived chat is the archive's, so Work counts two chats and one unread.
		expect("the first snapshot", "archive archive 1/1, work Work 2/1, family Family 2/1")
		change("a read of Work's unread chat", "work Work 2/0", func(q *coredb.Queries, a, _ int64) error {
			return q.ReadChat(context.Background(), coredb.ReadChatParams{ID: a})
		})
		change("an arrival into a chat both Spaces hold", "work Work 2/1, family Family 2/2",
			func(q *coredb.Queries, _, b int64) error {
				return q.NoteMessages(context.Background(), coredb.NoteMessagesParams{ID: b, Unread: 1, SortTs: 5000})
			})
		change("archiving a chat both Spaces hold", "archive archive 2/2, work Work 1/0, family Family 1/1",
			func(q *coredb.Queries, _, b int64) error { return q.ArchiveChat(context.Background(), b) })
		writeHeldSpaces(t, s, &apiv1.Space{Id: "work", Name: "Work", Chats: []string{formatInboxKey("a"), formatInboxKey("c")}})
		expect("a state that assigns another chat and drops the other Space", "work Work 2/1")
	})
}
