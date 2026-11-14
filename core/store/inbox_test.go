package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/chatkey"
)

// testNetworks names testNetwork as its connector would, for the badge.
var testNetworks = map[string]string{testNetwork: "Test Network"}

// inboxChat is a chat of testNetwork's login as an inbox test writes it, keyed by inboxKey(id).
type inboxChat struct {
	id, kind, title string
	// messages are written in order, into this chat; the newest's time is the chat's last activity.
	messages []coredb.InsertMessageParams
	// deleted deletes every message for everyone once it is written, as DeletePart does.
	deleted                        bool
	unread                         int64
	pinned, archived, markedUnread bool
	// mutedUntil is when the chat's mute ends, worked out as the chat is written, or nil for no mute.
	mutedUntil func() time.Time
}

// inboxKey is the key of the inbox test chat with the conversation id.
func inboxKey(id string) string { return chatkey.Of(testNetwork, "login", id) }

// writingChats writes testNetwork's login, the people seedChat names, and the chats, in order.
func writingChats(chats ...inboxChat) func(*coredb.Queries) error {
	return func(q *coredb.Queries) error {
		ctx := context.Background()
		account, err := q.Account(ctx, coredb.AccountParams{Network: testNetwork, LoginID: "login"})
		if err != nil {
			return err
		}
		for _, p := range []coredb.SetPersonParams{
			{Network: testNetwork, ID: "alice", Pn: "+60111", Name: "Alice"},
			{Network: testNetwork, ID: "bob", Name: "Bobby"},
		} {
			if err := q.SetPerson(ctx, p); err != nil {
				return err
			}
		}
		for _, c := range chats {
			chat, err := q.UpsertChat(ctx, coredb.UpsertChatParams{Key: inboxKey(c.id), AccountID: account,
				Kind: c.kind, Title: c.title, Capabilities: "{}"})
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
			if err := tag(ctx, q, chat, c); err != nil {
				return err
			}
		}
		return nil
	}
}

// tag pins, archives, marks unread and mutes a written chat as c says.
func tag(ctx context.Context, q *coredb.Queries, id int64, c inboxChat) error {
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

// observeInbox runs ObserveInbox with testNetworks, as observing does.
func observeInbox(ctx context.Context, s *Store,
	filter corev1.InboxFilter) <-chan observed[*corev1.ObserveInboxResponse] {
	return observing(ctx, func(ctx context.Context, send func(*corev1.ObserveInboxResponse) error) error {
		return s.ObserveInbox(ctx, &corev1.ObserveInboxRequest{Filter: filter}, testNetworks, send)
	})
}

// describeInbox writes an inbox update's changes as describe does, naming each chat by its id among ids.
func describeInbox(update *corev1.ObserveInboxResponse, ids ...string) string {
	idOf := map[string]string{"": ""}
	for _, id := range ids {
		idOf[inboxKey(id)] = id
	}
	rowKeys := make([]string, len(update.GetRows()))
	for i, row := range update.GetRows() {
		rowKeys[i] = row.Key
	}
	return describeNamed(update.GetSnapshot(), rowKeys, update.GetChanges(), func(key string) string { return idOf[key] })
}

func TestObserveInboxListsPinnedChatsFirstThenByLastActivityAsEachFilterPicks(t *testing.T) {
	t.Parallel()
	chats := []inboxChat{
		{id: "old", title: "Old", messages: []coredb.InsertMessageParams{message("bob", 1000, "a")}},
		{id: "new", title: "New", messages: []coredb.InsertMessageParams{message("bob", 5000, "b")}},
		{id: "pinned first", title: "P1", pinned: true, messages: []coredb.InsertMessageParams{message("bob", 2000, "c")}},
		// Pinned last, so above the chat pinned before it.
		{id: "pinned last", title: "P2", pinned: true},
		{id: "unread", kind: "dm", title: "Bobby", unread: 2,
			messages: []coredb.InsertMessageParams{message("bob", 3000, "d")}},
		{id: "marked", kind: "dm", title: "Alice", markedUnread: true,
			messages: []coredb.InsertMessageParams{message("alice", 4000, "e")}},
		{id: "archived", title: "Gone", archived: true, unread: 1,
			messages: []coredb.InsertMessageParams{message("bob", 6000, "f")}},
		{id: "community", kind: "space", title: "Community"},
	}
	ids := make([]string, len(chats))
	for i, c := range chats {
		ids[i] = c.id
	}
	for name, tc := range map[string]struct {
		filter corev1.InboxFilter
		want   string
	}{
		"every chat": {corev1.InboxFilter_INBOX_FILTER_ALL, "pinned last, pinned first, new, marked, unread, old"},
		"no filter at all": {corev1.InboxFilter_INBOX_FILTER_UNSPECIFIED,
			"pinned last, pinned first, new, marked, unread, old"},
		"unread":   {corev1.InboxFilter_INBOX_FILTER_UNREAD, "marked, unread"},
		"groups":   {corev1.InboxFilter_INBOX_FILTER_GROUPS, "pinned last, pinned first, new, old"},
		"archived": {corev1.InboxFilter_INBOX_FILTER_ARCHIVED, "archived"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := coreSQLite.Open(t)
				if err := s.Write(t.Context(), writingChats(chats...)); err != nil {
					t.Fatal(err)
				}
				snapshot, err := next(observeInbox(t.Context(), s, tc.filter))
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
	file      = id.ContentURIString("mxc://test/file")
)

// mediaPart is bob's one part with media c and a caption, as core/bridge writes one: its caption as its text, and its
// media_json upstream's encoding of the content's media fields, which a content of fields alone always has.
func mediaPart(caption string, c *event.MessageEventContent) []coredb.InsertMessageParams {
	media, err := json.Marshal(c)
	if err != nil {
		panic(err)
	}
	m := message("bob", 1000, caption)
	m.MediaJson = string(media)
	return []coredb.InsertMessageParams{m}
}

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
		chat: inboxChat{kind: "dm", title: "Bobby Tables",
			messages: []coredb.InsertMessageParams{message("bob", 1000, "hi")}},
		want:   &corev1.InboxRow{Title: "Bobby Tables", Initials: "BT", Kind: direct},
		status: delivered, summary: &corev1.MessageSummary{Text: "hi"}},
	"a group's text names its sender": {
		chat:   inboxChat{title: "Team", messages: []coredb.InsertMessageParams{message("bob", 1000, "hi")}},
		want:   &corev1.InboxRow{Title: "Team", Initials: "T", Kind: group},
		status: delivered, summary: &corev1.MessageSummary{SenderName: "Bobby", Text: "hi"}},
	"your own message names no sender and carries its ticks": {
		chat: inboxChat{title: "Team", messages: []coredb.InsertMessageParams{func() coredb.InsertMessageParams {
			m := message("me", 1000, "mine")
			m.Status = read
			return m
		}()}},
		want:   &corev1.InboxRow{Title: "Team", Initials: "T", Kind: group},
		status: read, summary: &corev1.MessageSummary{FromMe: true, Text: "mine"}},
	"the newest of several messages": {
		chat: inboxChat{title: "Team", messages: []coredb.InsertMessageParams{message("bob", 2000, "newer"),
			message("alice", 1000, "older")}},
		want:   &corev1.InboxRow{Title: "Team", Initials: "T", Kind: group},
		status: delivered, summary: &corev1.MessageSummary{SenderName: "Bobby", Text: "newer"}},
	"a chat with no message": {
		chat: inboxChat{title: "Quiet"},
		want: &corev1.InboxRow{Title: "Quiet", Initials: "Q", Kind: group}},
	"a title with no letter has no initials": {
		chat: inboxChat{kind: "dm", title: "+60 12-345 6789"},
		want: &corev1.InboxRow{Title: "+60 12-345 6789", Kind: direct}},
	"a photo with its caption": {
		chat: inboxChat{title: "Team", messages: mediaPart("look", &event.MessageEventContent{MsgType: event.MsgImage,
			URL: file, FileName: "image.jpg", Info: &event.FileInfo{MimeType: "image/jpeg"}})},
		want:   &corev1.InboxRow{Title: "Team", Initials: "T", Kind: group},
		status: delivered, summary: &corev1.MessageSummary{SenderName: "Bobby", Text: "look",
			MediaKind: corev1.MediaKind_MEDIA_KIND_PHOTO}},
	"a video": {
		chat: inboxChat{title: "Team", messages: mediaPart("", &event.MessageEventContent{MsgType: event.MsgVideo,
			URL: file, FileName: "video.mp4", Info: &event.FileInfo{MimeType: "video/mp4"}})},
		want:   &corev1.InboxRow{Title: "Team", Initials: "T", Kind: group},
		status: delivered, summary: &corev1.MessageSummary{SenderName: "Bobby",
			MediaKind: corev1.MediaKind_MEDIA_KIND_VIDEO}},
	"a GIF": {
		chat: inboxChat{title: "Team", messages: mediaPart("", &event.MessageEventContent{MsgType: event.MsgVideo,
			URL: file, FileName: "video.mp4", Info: &event.FileInfo{MimeType: "video/mp4", MauGIF: true}})},
		want:   &corev1.InboxRow{Title: "Team", Initials: "T", Kind: group},
		status: delivered, summary: &corev1.MessageSummary{SenderName: "Bobby",
			MediaKind: corev1.MediaKind_MEDIA_KIND_GIF}},
	"a voice note with its length": {
		chat: inboxChat{title: "Team", messages: mediaPart("", &event.MessageEventContent{MsgType: event.MsgAudio,
			URL: file, FileName: "Voice message.ogg", MSC3245Voice: &event.MSC3245Voice{},
			Info: &event.FileInfo{MimeType: "audio/ogg", Duration: 7000}})},
		want:   &corev1.InboxRow{Title: "Team", Initials: "T", Kind: group},
		status: delivered, summary: &corev1.MessageSummary{SenderName: "Bobby",
			MediaKind: corev1.MediaKind_MEDIA_KIND_VOICE, DurationMs: 7000}},
	"an audio file": {
		chat: inboxChat{title: "Team", messages: mediaPart("", &event.MessageEventContent{MsgType: event.MsgAudio,
			URL: file, FileName: "song.mp3", Info: &event.FileInfo{MimeType: "audio/mpeg", Duration: 200000}})},
		want:   &corev1.InboxRow{Title: "Team", Initials: "T", Kind: group},
		status: delivered, summary: &corev1.MessageSummary{SenderName: "Bobby",
			MediaKind: corev1.MediaKind_MEDIA_KIND_AUDIO}},
	"a document by its file name": {
		chat: inboxChat{title: "Team", messages: mediaPart("", &event.MessageEventContent{MsgType: event.MsgFile,
			URL: file, FileName: "Q3 report.pdf", Info: &event.FileInfo{MimeType: "application/pdf"}})},
		want:   &corev1.InboxRow{Title: "Team", Initials: "T", Kind: group},
		status: delivered, summary: &corev1.MessageSummary{SenderName: "Bobby", Text: "Q3 report.pdf",
			MediaKind: corev1.MediaKind_MEDIA_KIND_DOCUMENT}},
	"a document by its caption": {
		chat: inboxChat{title: "Team", messages: mediaPart("the report", &event.MessageEventContent{
			MsgType: event.MsgFile, URL: file, FileName: "Q3 report.pdf",
			Info: &event.FileInfo{MimeType: "application/pdf"}})},
		want:   &corev1.InboxRow{Title: "Team", Initials: "T", Kind: group},
		status: delivered, summary: &corev1.MessageSummary{SenderName: "Bobby", Text: "the report",
			MediaKind: corev1.MediaKind_MEDIA_KIND_DOCUMENT}},
	"a contact card by its contact's name": {
		chat: inboxChat{title: "Team", messages: mediaPart("", &event.MessageEventContent{MsgType: event.MsgFile,
			URL: file, FileName: "Siti Nur.vcf", Info: &event.FileInfo{MimeType: "text/vcard"}})},
		want:   &corev1.InboxRow{Title: "Team", Initials: "T", Kind: group},
		status: delivered, summary: &corev1.MessageSummary{SenderName: "Bobby", Text: "Siti Nur",
			MediaKind: corev1.MediaKind_MEDIA_KIND_CONTACT}},
	// A sticker part's content has no msgtype, as bridgev2 sends it.
	"a sticker": {
		chat: inboxChat{title: "Team", messages: mediaPart("", &event.MessageEventContent{URL: file,
			FileName: "sticker.webp", Info: &event.FileInfo{MimeType: "image/webp"}})},
		want:   &corev1.InboxRow{Title: "Team", Initials: "T", Kind: group},
		status: delivered, summary: &corev1.MessageSummary{SenderName: "Bobby",
			MediaKind: corev1.MediaKind_MEDIA_KIND_STICKER}},
	"a location": {
		chat: inboxChat{title: "Team", messages: mediaPart("", &event.MessageEventContent{MsgType: event.MsgLocation,
			GeoURI: "geo:3.15,101.71"})},
		want:   &corev1.InboxRow{Title: "Team", Initials: "T", Kind: group},
		status: delivered, summary: &corev1.MessageSummary{SenderName: "Bobby",
			MediaKind: corev1.MediaKind_MEDIA_KIND_LOCATION}},
	"a message deleted for everyone": {
		chat: inboxChat{title: "Team", deleted: true, messages: mediaPart("look", &event.MessageEventContent{
			MsgType: event.MsgImage, URL: file, FileName: "image.jpg"})},
		want:   &corev1.InboxRow{Title: "Team", Initials: "T", Kind: group},
		status: delivered, summary: &corev1.MessageSummary{SenderName: "Bobby", Deleted: true}},
	"a message you deleted": {
		chat: inboxChat{kind: "dm", title: "Bobby", deleted: true,
			messages: []coredb.InsertMessageParams{message("me", 1000, "oops")}},
		want:   &corev1.InboxRow{Title: "Bobby", Initials: "B", Kind: direct},
		status: corev1.MessageStatus_MESSAGE_STATUS_PENDING, summary: &corev1.MessageSummary{FromMe: true, Deleted: true}},
	"unread, marked unread and pinned": {
		chat: inboxChat{title: "Team", unread: 3, markedUnread: true, pinned: true},
		want: &corev1.InboxRow{Title: "Team", Initials: "T", Kind: group, Unread: 3, MarkedUnread: true, Pinned: true}},
	"muted for eight hours": {
		chat: inboxChat{title: "Team", mutedUntil: in(8 * time.Hour)},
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
				if err := s.Write(t.Context(), writingChats(tc.chat)); err != nil {
					t.Fatal(err)
				}
				snapshot, err := next(observeInbox(t.Context(), s, corev1.InboxFilter_INBOX_FILTER_ALL))
				if err != nil {
					t.Fatal(err)
				}
				want := proto.CloneOf(tc.want)
				want.Key, want.AccountKey = inboxKey("chat"), chatkey.AccountKey(testNetwork, "login")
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

// in is a mute's end, d after the chat is written.
func in(d time.Duration) func() time.Time { return func() time.Time { return time.Now().Add(d) } }

func TestATimedMuteEndsInTheListWithNoWrite(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		muted := time.Now()
		if err := s.Write(t.Context(), writingChats(inboxChat{id: "short", title: "Short", mutedUntil: in(time.Hour)},
			inboxChat{id: "long", title: "Long", mutedUntil: in(8 * time.Hour)})); err != nil {
			t.Fatal(err)
		}
		updates := observeInbox(t.Context(), s, corev1.InboxFilter_INBOX_FILTER_ALL)
		snapshot, err := next(updates)
		if err != nil || !slices.EqualFunc(snapshot.GetRows(), []bool{true, true},
			func(row *corev1.InboxRow, muted bool) bool { return row.Muted == muted }) {
			t.Fatalf("snapshot %v (%v), want both chats muted", snapshot.GetRows(), err)
		}
		for _, step := range []struct {
			ends time.Duration
			want string
		}{{time.Hour, "update short"}, {8 * time.Hour, "update long"}} {
			time.Sleep(time.Until(muted.Add(step.ends)))
			update, err := next(updates)
			if got := describeInbox(update, "short", "long"); err != nil || got != step.want ||
				update.GetRows()[0].Muted || !time.Now().Equal(muted.Add(step.ends)) {
				t.Errorf("at %v: got %q (%v) at %v, want %q, unmuted", step.ends, got, err, time.Since(muted), step.want)
			}
		}
		if update, err := next(updates); err == nil {
			t.Errorf("got %q once every mute ended, want nothing until a write", describeInbox(update, "short", "long"))
		}
	})
}

func TestANewMessageTakesItsChatToTheTopOfTheList(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), writingChats(
			inboxChat{id: "a", title: "A", messages: []coredb.InsertMessageParams{message("bob", 3000, "first")}},
			inboxChat{id: "b", title: "B", messages: []coredb.InsertMessageParams{message("bob", 2000, "second")}},
			inboxChat{id: "c", title: "C", messages: []coredb.InsertMessageParams{message("bob", 1000, "third")}},
		)); err != nil {
			t.Fatal(err)
		}
		updates := observeInbox(t.Context(), s, corev1.InboxFilter_INBOX_FILTER_ALL)
		if snapshot, err := next(updates); err != nil || describeInbox(snapshot, "a", "b", "c") != "snapshot a b c" {
			t.Fatalf("got %q (%v), want the snapshot a b c", describeInbox(snapshot, "a", "b", "c"), err)
		}
		if err := s.Write(t.Context(), func(q *coredb.Queries) error {
			chat, err := q.Chat(context.Background(), inboxKey("c"))
			if err != nil {
				return err
			}
			m := message("alice", 4000, "newest")
			m.ChatID = chat.ID
			if _, err := q.InsertMessage(context.Background(), m); err != nil {
				return err
			}
			return q.NoteMessages(context.Background(), coredb.NoteMessagesParams{ID: chat.ID, Unread: 1, SortTs: 4000})
		}); err != nil {
			t.Fatal(err)
		}
		update, err := next(updates)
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

// BenchmarkInboxOfManyChats reads the first snapshot of a list of inboxLimit chats, each with its newest message
// among many: what the chat list waits for before its first frame, and what each commit costs it.
func BenchmarkInboxOfManyChats(b *testing.B) {
	s := coreSQLite.Open(b)
	chats := make([]inboxChat, inboxLimit+100)
	for i := range chats {
		messages := make([]coredb.InsertMessageParams, 100)
		for j := range messages {
			messages[j] = message([]string{"alice", "bob", "me"}[j%3], int64(i*1000+j), fmt.Sprint("message ", j))
		}
		chats[i] = inboxChat{id: fmt.Sprint(i), title: fmt.Sprint("Chat ", i), messages: messages}
	}
	if err := s.Write(context.Background(), writingChats(chats...)); err != nil {
		b.Fatal(err)
	}
	stop := errors.New("the first update arrived")
	for b.Loop() {
		err := s.ObserveInbox(context.Background(), &corev1.ObserveInboxRequest{}, testNetworks,
			func(response *corev1.ObserveInboxResponse) error {
				if len(response.Rows) != inboxLimit {
					return fmt.Errorf("the first update has %d rows, want %d", len(response.Rows), inboxLimit)
				}
				return stop
			})
		if !errors.Is(err, stop) {
			b.Fatal(err)
		}
	}
}
