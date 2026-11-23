package bridge

import (
	"reflect"
	"testing"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"

	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/harness/templates"
)

// past is a message of one part in a chat's history, which a sender sent at their nth time.
func past(msg networkid.MessageID, sender bridgev2.EventSender, n int, body string) *bridgev2.BackfillMessage {
	return &bridgev2.BackfillMessage{ID: msg, Sender: sender, Timestamp: at(n),
		ConvertedMessage: &bridgev2.ConvertedMessage{Parts: []*bridgev2.ConvertedMessagePart{{Type: event.EventMessage,
			Content: text(body)}}}}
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
				past("h1", alice, 1, "a"), past("h2", alice, 2, "b")}},
			want:   []coredb.Message{received("h1", 1, "a"), received("h2", 2, "b")},
			unread: 2,
		},
		"an album in history is one unread message": {
			history: bridgev2.FetchMessagesResponse{Messages: []*bridgev2.BackfillMessage{{ID: "h1", Sender: alice,
				Timestamp: at(1), ConvertedMessage: albumParts("a", "b", "c")}}},
			want:   receivedAlbum("h1", 1, "a", "b", "c"),
			unread: 1,
		},
		"history the user read": {
			history: bridgev2.FetchMessagesResponse{MarkRead: true, Messages: []*bridgev2.BackfillMessage{
				past("h1", alice, 1, "a"), past("h2", alice, 2, "b")}},
			want: []coredb.Message{with(received("h1", 1, "a"), seen), with(received("h2", 2, "b"), seen)},
		},
		"history the user wrote in, from any device, is read up to their message": {
			history: bridgev2.FetchMessagesResponse{Messages: []*bridgev2.BackfillMessage{
				past("h1", alice, 1, "a"), past("h2", me, 2, "b"), past("h3", alice, 3, "c")}},
			want: []coredb.Message{with(received("h1", 1, "a"), seen), own("h2", 2, "b"),
				received("h3", 3, "c")},
			unread: 1,
		},
		"a reaction in history": {
			history: bridgev2.FetchMessagesResponse{Messages: []*bridgev2.BackfillMessage{func() *bridgev2.BackfillMessage {
				m := past("m1", alice, 1, "a")
				m.Reactions = []*bridgev2.BackfillReaction{{Sender: me, Emoji: "👍", Timestamp: at(2)}}
				return m
			}()}},
			want:      []coredb.Message{received("m1", 1, "a")},
			reactions: []coredb.Reaction{reaction(me, 2, "", "👍")},
			unread:    1,
		},
		"bridgev2 names history's parts by the ids the batch gave them": {
			history: bridgev2.FetchMessagesResponse{Messages: []*bridgev2.BackfillMessage{
				past("h1", alice, 1, "a"), past("h2", alice, 2, "b")}},
			events: []bridgev2.RemoteEvent{edited(dm, "h1", alice, 3, "edited"), readUpTo("h2", me, 4)},
			want: []coredb.Message{with(received("h1", 1, "edited"), func(m *coredb.Message) {
				seen(m)
				m.EditedTs = at(3).UnixMilli()
			}), with(received("h2", 2, "b"), seen)},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t),
				&network{info: bridgev2.ChatInfo{CanBackfill: true}, history: tc.history})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			// The chat is made, and backfilled, as the network syncs it.
			if err := b.send(resynced(dm, 0, bridgev2.ChatInfo{CanBackfill: true})); err != nil {
				t.Fatal(err)
			}
			if err := b.send(tc.events...); err != nil {
				t.Fatal(err)
			}
			got, err := b.read(t.Context(), dm)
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
