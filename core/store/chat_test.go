package store

import (
	"context"
	"fmt"
	"testing"
	"testing/synctest"
	"time"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/event"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/chatkey"
)

// observeChat runs ObserveChat on the inbox test chat with the id, with testNetworks, as observing does.
func observeChat(ctx context.Context, s *Store, id string) <-chan observed[*corev1.ObserveChatResponse] {
	return observing(ctx, func(ctx context.Context, send func(*corev1.ObserveChatResponse) error) error {
		return s.ObserveChat(ctx, &corev1.ObserveChatRequest{ChatKey: inboxKey(id)}, testNetworks, send)
	})
}

// describeChat writes a chat update's changes as describe does, naming the chat by its id.
func describeChat(update *corev1.ObserveChatResponse, id string) string {
	rowKeys := make([]string, len(update.GetRows()))
	for i, row := range update.GetRows() {
		rowKeys[i] = row.Key
	}
	return describeNamed(update.GetSnapshot(), rowKeys, update.GetChanges(), func(key string) string {
		if key == inboxKey(id) {
			return id
		}
		return key
	})
}

// decodesAsTheAppsDo is why the apps' generated decoders would refuse m once it crosses the wire, or nil. They
// require what tools/codegen's kotlinCodec and its Swift twin do: every singular message field and enum field
// present (proto3 omits a nil message and an enum's zero), and a case of every oneof, in every message m holds.
func decodesAsTheAppsDo(m proto.Message) error {
	b, err := proto.Marshal(m)
	if err != nil {
		return err
	}
	decoded := m.ProtoReflect().New().Interface()
	if err := proto.Unmarshal(b, decoded); err != nil {
		return err
	}
	return requiredPresent(decoded.ProtoReflect())
}

// requiredPresent is decodesAsTheAppsDo's walk over one decoded message and each message it holds.
func requiredPresent(m protoreflect.Message) error {
	fields := m.Descriptor().Fields()
	for i := range fields.Len() {
		f := fields.Get(i)
		switch {
		case f.IsMap():
		case f.ContainingOneof() != nil && !f.ContainingOneof().IsSynthetic():
			if m.WhichOneof(f.ContainingOneof()) == nil {
				return fmt.Errorf("missing %s", f.ContainingOneof().FullName())
			}
		case f.IsList():
			if f.Kind() == protoreflect.MessageKind {
				list := m.Get(f).List()
				for j := range list.Len() {
					if err := requiredPresent(list.Get(j).Message()); err != nil {
						return err
					}
				}
			}
			continue
		case (f.Kind() == protoreflect.MessageKind || f.Kind() == protoreflect.EnumKind) && !m.Has(f):
			return fmt.Errorf("missing %s", f.FullName())
		}
		if f.Kind() == protoreflect.MessageKind && m.Has(f) {
			if err := requiredPresent(m.Get(f).Message()); err != nil {
				return err
			}
		}
	}
	return nil
}

// chatRowCases are the bar's rows, each from one chat as the inbox tests write it; want leaves out the key, the
// account and the network's name, which every case shares.
var chatRowCases = map[string]struct {
	chat inboxChat
	want *corev1.ChatRow
}{
	"a group, with its picture": {
		chat: inboxChat{title: "Team Rocket", avatar: "mxc://example/team"},
		want: &corev1.ChatRow{Title: "Team Rocket", Initials: "TR", Avatar: "mxc://example/team", Kind: group}},
	"a direct chat": {
		chat: inboxChat{kind: string(database.RoomTypeDM), title: "Bobby"},
		want: &corev1.ChatRow{Title: "Bobby", Initials: "B", Kind: direct}},
	"a direct chat named by a number": {
		chat: inboxChat{kind: string(database.RoomTypeDM), title: "+60 12-345 6789"},
		want: &corev1.ChatRow{Title: "+60 12-345 6789", Kind: direct}},
	"muted for eight hours": {
		chat: inboxChat{title: "Team", mutedUntil: in(8 * time.Hour)},
		want: &corev1.ChatRow{Title: "Team", Initials: "T", Kind: group, Muted: true}},
	"muted for good": {
		chat: inboxChat{title: "Team", mutedUntil: func() time.Time { return event.MutedForever }},
		want: &corev1.ChatRow{Title: "Team", Initials: "T", Kind: group, Muted: true}},
	"a mute that has ended": {
		chat: inboxChat{title: "Team", mutedUntil: in(-time.Minute)},
		want: &corev1.ChatRow{Title: "Team", Initials: "T", Kind: group}},
}

func TestTheChatsRowCarriesWhatItsBarDraws(t *testing.T) {
	t.Parallel()
	for name, tc := range chatRowCases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := coreSQLite.Open(t)
				tc.chat.id = "chat"
				if err := s.Write(t.Context(), writingChats(tc.chat)); err != nil {
					t.Fatal(err)
				}
				snapshot, err := next(observeChat(t.Context(), s, "chat"))
				want := proto.CloneOf(tc.want)
				want.Key, want.AccountKey = inboxKey("chat"), chatkey.AccountKey(testNetwork, "login")
				want.NetworkName, want.Capabilities = "Test Network", &corev1.ChatCapabilities{}
				if rows := snapshot.GetRows(); err != nil || !snapshot.GetSnapshot() || len(rows) != 1 ||
					!proto.Equal(rows[0], want) {
					t.Errorf("got the snapshot %v (%v), want the one row %v", snapshot, err, want)
				}
				if err := decodesAsTheAppsDo(snapshot); err != nil {
					t.Errorf("the apps' decoders refuse the snapshot: %v", err)
				}
			})
		})
	}
}

// A chat the phone does not hold has no row, so the conversation has nothing to show; once a chat goes, a snapshot of
// no row (smaller than its removal) closes the conversation.
func TestObserveChatSendsNoRowForAMissingChatOrOnceTheChatIsGone(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), writingChats(inboxChat{id: "chat", title: "Team"})); err != nil {
			t.Fatal(err)
		}
		if snapshot, err := next(observeChat(t.Context(), s, "missing")); err != nil ||
			describeChat(snapshot, "missing") != "snapshot " {
			t.Errorf("a missing chat: got %v (%v), want a snapshot of no row", snapshot, err)
		}
		updates := observeChat(t.Context(), s, "chat")
		if snapshot, err := next(updates); err != nil || describeChat(snapshot, "chat") != "snapshot chat" {
			t.Fatalf("got %v (%v), want a snapshot of the chat", snapshot, err)
		}
		if err := s.Write(t.Context(), func(q *coredb.Queries) error {
			account, err := q.Account(t.Context(), coredb.AccountParams{Network: testNetwork, LoginID: "login"})
			if err != nil {
				return err
			}
			id, err := q.UpsertChat(t.Context(), coredb.UpsertChatParams{Key: inboxKey("chat"), AccountID: account,
				Title: "Team", Capabilities: "{}"})
			if err != nil {
				return err
			}
			return q.DeleteChat(t.Context(), id)
		}); err != nil {
			t.Fatal(err)
		}
		if update, err := next(updates); err != nil || describeChat(update, "chat") != "snapshot " {
			t.Errorf("once the chat is gone: got %v (%v), want a snapshot of no row", update, err)
		}
	})
}

// A rename the source sends retitles the bar, its letters with it; a write to another chat sends the bar nothing.
func TestARenameRetitlesTheBarAndItsInitials(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), writingChats(inboxChat{id: "chat", title: "Team"},
			inboxChat{id: "other", title: "Other"})); err != nil {
			t.Fatal(err)
		}
		updates := observeChat(t.Context(), s, "chat")
		if _, err := next(updates); err != nil {
			t.Fatal(err)
		}
		if err := s.Write(t.Context(), writingChats(inboxChat{id: "other", title: "Others"})); err != nil {
			t.Fatal(err)
		}
		if update, err := next(updates); err == nil {
			t.Errorf("got %q for another chat's rename, want nothing", describeChat(update, "chat"))
		}
		if err := s.Write(t.Context(), writingChats(inboxChat{id: "chat", title: "Night Shift"})); err != nil {
			t.Fatal(err)
		}
		update, err := next(updates)
		if got := describeChat(update, "chat"); err != nil || got != "update chat" ||
			update.GetRows()[0].Title != "Night Shift" || update.GetRows()[0].Initials != "NS" {
			t.Errorf("got %q %v (%v), want update chat, titled Night Shift with NS", got, update.GetRows(), err)
		}
	})
}

func TestATimedMuteEndsInTheBarWithNoWrite(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		muted := time.Now()
		if err := s.Write(t.Context(), writingChats(inboxChat{id: "chat", title: "Team",
			mutedUntil: in(time.Hour)})); err != nil {
			t.Fatal(err)
		}
		updates := observeChat(t.Context(), s, "chat")
		if snapshot, err := next(updates); err != nil || len(snapshot.GetRows()) != 1 || !snapshot.GetRows()[0].Muted {
			t.Fatalf("snapshot %v (%v), want the chat muted", snapshot.GetRows(), err)
		}
		time.Sleep(time.Until(muted.Add(time.Hour)))
		update, err := next(updates)
		if got := describeChat(update, "chat"); err != nil || got != "update chat" || update.GetRows()[0].Muted ||
			!time.Now().Equal(muted.Add(time.Hour)) {
			t.Errorf("got %q (%v) at %v, want update chat, unmuted, at the hour", got, err, time.Since(muted))
		}
		if update, err := next(updates); err == nil {
			t.Errorf("got %q once the mute ended, want nothing until a write", describeChat(update, "chat"))
		}
	})
}
