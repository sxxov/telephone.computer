package bridge

import (
	"reflect"
	"testing"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"

	"telephone.computer/core/harness/network"
	coredb "telephone.computer/core/store/gen"
)

// makeBackfillMessage returns a message of one part in a chat's history, which a sender sent at their nth time.
func makeBackfillMessage(msg networkid.MessageID, sender bridgev2.EventSender, n int,
	body string,
) *bridgev2.BackfillMessage {
	return &bridgev2.BackfillMessage{ID: msg, Sender: sender, Timestamp: deriveEventTime(n),
		ConvertedMessage: &bridgev2.ConvertedMessage{Parts: []*bridgev2.ConvertedMessagePart{{Type: event.EventMessage,
			Content: makeText(body)}}}}
}

func TestAChatsHistoryArrivesInOneBatch(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		history   bridgev2.FetchMessagesResponse
		events    []bridgev2.RemoteEvent // after the history
		want      []coredb.Message
		reactions []coredb.Reaction
		unread    int64
	}{
		"history the user has not read": {
			history: bridgev2.FetchMessagesResponse{Messages: []*bridgev2.BackfillMessage{
				makeBackfillMessage("h1", alice, 1, "a"), makeBackfillMessage("h2", alice, 2, "b")}},
			want:   []coredb.Message{expectReceivedRow("h1", 1, "a"), expectReceivedRow("h2", 2, "b")},
			unread: 2,
		},
		"an album in history is one unread message": {
			history: bridgev2.FetchMessagesResponse{Messages: []*bridgev2.BackfillMessage{{ID: "h1", Sender: alice,
				Timestamp: deriveEventTime(1), ConvertedMessage: convertAlbum("a", "b", "c")}}},
			want:   expectAlbumRows("h1", 1, "a", "b", "c"),
			unread: 1,
		},
		"history the user read": {
			history: bridgev2.FetchMessagesResponse{MarkRead: true, Messages: []*bridgev2.BackfillMessage{
				makeBackfillMessage("h1", alice, 1, "a"), makeBackfillMessage("h2", alice, 2, "b")}},
			want: []coredb.Message{changeRow(expectReceivedRow("h1", 1, "a"), markRead),
				changeRow(expectReceivedRow("h2", 2, "b"), markRead)},
		},
		"history the user wrote in, from any device, is read up to their message": {
			history: bridgev2.FetchMessagesResponse{Messages: []*bridgev2.BackfillMessage{
				makeBackfillMessage("h1", alice, 1, "a"), makeBackfillMessage("h2", me, 2, "b"),
				makeBackfillMessage("h3", alice, 3, "c")}},
			want: []coredb.Message{changeRow(expectReceivedRow("h1", 1, "a"), markRead), expectOwnRow("h2", 2, "b"),
				expectReceivedRow("h3", 3, "c")},
			unread: 1,
		},
		"a reaction in history": {
			history: bridgev2.FetchMessagesResponse{Messages: []*bridgev2.BackfillMessage{func() *bridgev2.BackfillMessage {
				m := makeBackfillMessage("m1", alice, 1, "a")
				m.Reactions = []*bridgev2.BackfillReaction{{Sender: me, Emoji: "👍", Timestamp: deriveEventTime(2)}}
				return m
			}()}},
			want:      []coredb.Message{expectReceivedRow("m1", 1, "a")},
			reactions: []coredb.Reaction{expectReactionRow(me, 2, "", "👍")},
			unread:    1,
		},
		"bridgev2 names history's parts by the ids the batch gave them": {
			history: bridgev2.FetchMessagesResponse{Messages: []*bridgev2.BackfillMessage{
				makeBackfillMessage("h1", alice, 1, "a"), makeBackfillMessage("h2", alice, 2, "b")}},
			events: []bridgev2.RemoteEvent{makeEdit(dm, "h1", alice, 3, "edited"), makeReadReceipt("h2", me, 4)},
			want: []coredb.Message{changeRow(expectReceivedRow("h1", 1, "edited"), func(m *coredb.Message) {
				markRead(m)
				m.EditedTs = deriveEventTime(3).UnixMilli()
			}), changeRow(expectReceivedRow("h2", 2, "b"), markRead)},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t),
				&world{info: bridgev2.ChatInfo{CanBackfill: true}, history: tc.history})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			// The chat is made, and backfilled, as the network syncs it.
			if err := b.send(makeChatResync(dm, 0, bridgev2.ChatInfo{CanBackfill: true})); err != nil {
				t.Fatal(err)
			}
			if err := b.send(tc.events...); err != nil {
				t.Fatal(err)
			}
			got, err := b.readChatRows(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(got.parts, tc.want) || !reflect.DeepEqual(got.reactions, tc.reactions) ||
				got.chat.Unread != tc.unread {
				t.Errorf("parts %+v, reactions %+v, %d unread; want %+v, %+v, %d", got.parts, got.reactions,
					got.chat.Unread, tc.want, tc.reactions, tc.unread)
			}
		})
	}
}

// History marks nothing due to notify, neither a contact's message nor their reaction to the user's: the user saw it
// on the network, or it is too old to notify.
func TestHistoryIsNeverDueToNotify(t *testing.T) {
	t.Parallel()
	own := makeBackfillMessage("h1", me, 1, "a")
	own.Reactions = []*bridgev2.BackfillReaction{{Sender: alice, Emoji: "👍", Timestamp: deriveEventTime(3)}}
	b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{
		info: bridgev2.ChatInfo{CanBackfill: true},
		history: bridgev2.FetchMessagesResponse{Messages: []*bridgev2.BackfillMessage{own,
			makeBackfillMessage("h2", alice, 2, "b")}},
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	if err := b.send(makeChatResync(dm, 0, bridgev2.ChatInfo{CanBackfill: true})); err != nil {
		t.Fatal(err)
	}
	got, err := b.readChatRows(t.Context(), dm)
	if err != nil || len(got.parts) != 2 || len(got.reactions) != 1 {
		t.Fatalf("history wrote parts %+v and reactions %+v, %v; want both messages and the reaction", got.parts,
			got.reactions, err)
	}
	if due, err := b.claimDue(t.Context()); err != nil || due != nil {
		t.Errorf("history left due %q, %v", due, err)
	}
}
