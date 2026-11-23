package bridge

import (
	"context"
	"database/sql"
	"encoding/json"
	"reflect"
	"strconv"
	"testing"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"
	"maunium.net/go/mautrix/event"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge/markup"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/harness/templates"
)

// text is a plain text message's content.
func text(body string) *event.MessageEventContent {
	return &event.MessageEventContent{MsgType: event.MsgText, Body: body}
}

// sent is a message of one part that a sender sent to a chat at their nth time.
func sent(key networkid.PortalKey, msg networkid.MessageID, sender bridgev2.EventSender, n int,
	content *event.MessageEventContent,
) *simplevent.PreConvertedMessage {
	return &simplevent.PreConvertedMessage{EventMeta: in(key, bridgev2.RemoteEventMessage, sender, n), ID: msg,
		Data: &bridgev2.ConvertedMessage{Parts: []*bridgev2.ConvertedMessagePart{{Type: event.EventMessage,
			Content: content}}}}
}

// albumParts are a message's parts of text, one per body, as a Meta photo album sends one message in parts.
func albumParts(bodies ...string) *bridgev2.ConvertedMessage {
	parts := make([]*bridgev2.ConvertedMessagePart, len(bodies))
	for i, body := range bodies {
		parts[i] = &bridgev2.ConvertedMessagePart{ID: albumPart(i), Type: event.EventMessage, Content: text(body)}
	}
	return &bridgev2.ConvertedMessage{Parts: parts}
}

// albumPart is the id of an album's ith part.
func albumPart(i int) networkid.PartID { return networkid.PartID("p" + strconv.Itoa(i)) }

// album is a message of a part per body that a sender sent to a chat at their nth time.
func album(key networkid.PortalKey, msg networkid.MessageID, sender bridgev2.EventSender, n int,
	bodies ...string,
) *simplevent.PreConvertedMessage {
	return &simplevent.PreConvertedMessage{EventMeta: in(key, bridgev2.RemoteEventMessage, sender, n), ID: msg,
		Data: albumParts(bodies...)}
}

// receivedAlbum is the rows of an album Alice sent the user at her nth time.
func receivedAlbum(msg string, n int, bodies ...string) []coredb.Message {
	rows := make([]coredb.Message, len(bodies))
	for i, body := range bodies {
		rows[i] = with(received(msg, n, body), func(m *coredb.Message) { m.Part = string(albumPart(i)) })
	}
	return rows
}

// quoting is a message that quotes another.
func quoting(target networkid.MessageID, msg *simplevent.PreConvertedMessage) *simplevent.PreConvertedMessage {
	msg.Data.ReplyTo = &networkid.MessageOptionalPartID{MessageID: target}
	return msg
}

// quotingPart is a message that quotes the part partID of another.
func quotingPart(target networkid.MessageID, partID networkid.PartID,
	msg *simplevent.PreConvertedMessage) *simplevent.PreConvertedMessage {
	msg.Data.ReplyTo = &networkid.MessageOptionalPartID{MessageID: target, PartID: &partID}
	return msg
}

// edited is a sender's edit of their message to a new text.
func edited(key networkid.PortalKey, msg networkid.MessageID, sender bridgev2.EventSender, n int,
	body string,
) *simplevent.Message[string] {
	return &simplevent.Message[string]{EventMeta: in(key, bridgev2.RemoteEventEdit, sender, n), Data: body,
		TargetMessage: msg, ConvertEditFunc: func(_ context.Context, _ *bridgev2.Portal, _ bridgev2.MatrixAPI,
			existing []*database.Message, body string,
		) (*bridgev2.ConvertedEdit, error) {
			return &bridgev2.ConvertedEdit{ModifiedParts: []*bridgev2.ConvertedEditPart{{Part: existing[0],
				Type: event.EventMessage, Content: text(body)}}}, nil
		}}
}

// removed is a sender deleting their message for everyone.
func removed(key networkid.PortalKey, msg networkid.MessageID, sender bridgev2.EventSender,
	n int,
) *simplevent.MessageRemove {
	return &simplevent.MessageRemove{EventMeta: in(key, bridgev2.RemoteEventMessageRemove, sender, n),
		TargetMessage: msg}
}

// received is a part of a message Alice sent the user, at her nth time, as its row holds it on their device.
func received(msg string, n int, body string) coredb.Message {
	return coredb.Message{SourceID: formatSourceID(msg), SortTs: at(n).UnixMilli(), Sender: string(alice.Sender), Text: body,
		Status: statusDelivered}
}

// with is a part's row as change leaves it.
func with(part coredb.Message, change func(*coredb.Message)) coredb.Message {
	change(&part)
	return part
}

// seen is a part the user read.
func seen(part *coredb.Message) { part.Status = statusRead }

// own is a part of a message the user sent, from any device, at their nth time, as its row holds it.
func own(msg string, n int, body string) coredb.Message {
	return coredb.Message{SourceID: formatSourceID(msg), SortTs: at(n).UnixMilli(), Sender: string(me.Sender), FromMe: true,
		Text: body, Status: statusSent}
}

// A part's statuses: the user's on the network, or on the contact's device; or a part to the user, on theirs, or read.
const (
	statusSent      = corev1.MessageStatus_MESSAGE_STATUS_SENT
	statusDelivered = corev1.MessageStatus_MESSAGE_STATUS_DELIVERED
	statusRead      = corev1.MessageStatus_MESSAGE_STATUS_READ
)

// partCases are the parts network messages become: each case sends its events to the direct chat, whose parts are
// then want, with unread messages unread.
var partCases = map[string]struct {
	events []bridgev2.RemoteEvent
	want   []coredb.Message
	unread int64
}{
	"a contact's message is received and unread": {
		events: []bridgev2.RemoteEvent{sent(dm, "m1", alice, 1, text("hi"))},
		want:   []coredb.Message{received("m1", 1, "hi")},
		unread: 1,
	},
	"an album, one message in three parts, is one unread message": {
		events: []bridgev2.RemoteEvent{album(dm, "m1", alice, 1, "a", "b", "c")},
		want:   receivedAlbum("m1", 1, "a", "b", "c"),
		unread: 1,
	},
	"a read leaves the albums after it one unread message each": {
		events: []bridgev2.RemoteEvent{album(dm, "m1", alice, 1, "a", "b"), album(dm, "m2", alice, 2, "c", "d"),
			readUpTo("m1", me, 3)},
		want: append([]coredb.Message{with(received("m1", 1, "a"), func(m *coredb.Message) {
			seen(m)
			m.Part = string(albumPart(0))
		}), with(received("m1", 1, "b"), func(m *coredb.Message) {
			seen(m)
			m.Part = string(albumPart(1))
		})}, receivedAlbum("m2", 2, "c", "d")...),
		unread: 1,
	},
	"the user's message from another device is theirs and sent": {
		events: []bridgev2.RemoteEvent{sent(dm, "m1", me, 1, text("hi"))},
		want:   []coredb.Message{own("m1", 1, "hi")},
	},
	"a reply names the message it quotes, and the user's reply reads the chat": {
		events: []bridgev2.RemoteEvent{sent(dm, "m1", alice, 1, text("hi")),
			quoting("m1", sent(dm, "m2", me, 2, text("hello")))},
		want: []coredb.Message{with(received("m1", 1, "hi"), seen),
			with(own("m2", 2, "hello"), func(m *coredb.Message) { m.ReplyTo = "m1" })},
	},
	"a reply that names a part of the message it quotes keeps the part": {
		events: []bridgev2.RemoteEvent{album(dm, "m1", alice, 1, "a", "b"),
			quotingPart("m1", albumPart(1), sent(dm, "m2", me, 2, text("hello")))},
		want: []coredb.Message{with(received("m1", 1, "a"), func(m *coredb.Message) {
			seen(m)
			m.Part = string(albumPart(0))
		}), with(received("m1", 1, "b"), func(m *coredb.Message) {
			seen(m)
			m.Part = string(albumPart(1))
		}), with(own("m2", 2, "hello"), func(m *coredb.Message) {
			m.ReplyTo, m.ReplyToPart = "m1", sql.NullString{String: string(albumPart(1)), Valid: true}
		})},
	},
	"formatted text keeps only the markup the timeline draws": {
		events: []bridgev2.RemoteEvent{sent(dm, "m1", alice, 1, &event.MessageEventContent{MsgType: event.MsgText,
			Body: "bold", Format: event.FormatHTML, FormattedBody: `<b onclick="x()">bold</b><script>x()</script>`})},
		want:   []coredb.Message{with(received("m1", 1, "bold"), func(m *coredb.Message) { m.Markup = markup.Of("<b>bold</b>") })},
		unread: 1,
	},
	"an edit replaces the part's text": {
		events: []bridgev2.RemoteEvent{sent(dm, "m1", alice, 1, text("hi")), edited(dm, "m1", alice, 2, "hello")},
		want: []coredb.Message{with(received("m1", 1, "hello"),
			func(m *coredb.Message) { m.EditedTs = at(2).UnixMilli() })},
		unread: 1,
	},
	"a delete for everyone keeps the part without its content": {
		events: []bridgev2.RemoteEvent{sent(dm, "m1", alice, 1, text("hi")), removed(dm, "m1", alice, 2)},
		want:   []coredb.Message{with(received("m1", 1, ""), func(m *coredb.Message) { m.Deleted = true })},
		unread: 1,
	},
}

func TestNetworkMessagesBecomePartsOfTheirChat(t *testing.T) {
	t.Parallel()
	for name, tc := range partCases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), &world{})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.send(tc.events...); err != nil {
				t.Fatal(err)
			}
			got, err := b.read(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(got.parts, tc.want) || got.chat.Unread != tc.unread {
				t.Errorf("parts %+v, %d unread; want %+v, %d unread", got.parts, got.chat.Unread, tc.want, tc.unread)
			}
		})
	}
}

// A part bridgev2 sends to a chat whose row is gone fails, rather than vanishing as a part the chat already holds.
func TestAPartForAChatWhoseRowIsGoneFails(t *testing.T) {
	t.Parallel()
	b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), &world{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	if err := b.send(sent(dm, "m1", alice, 1, text("hi"))); err != nil {
		t.Fatal(err)
	}
	got, err := b.read(t.Context(), dm)
	if err != nil {
		t.Fatal(err)
	}
	if err := b.store.Write(t.Context(), func(q *coredb.Queries) error {
		return q.DeleteChat(t.Context(), got.chat.ID)
	}); err != nil {
		t.Fatal(err)
	}
	if err := b.send(sent(dm, "m2", alice, 2, text("again"))); err == nil {
		t.Error("a part for a chat whose row is gone was taken as one the chat holds")
	}
}

// A media part keeps its caption as its text, and names the network's media, which the network fetches on demand.
func TestAMediaPartKeepsItsCaptionAndNamesTheNetworksMedia(t *testing.T) {
	t.Parallel()
	b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), &world{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	media := networkid.MediaID("photo-1")
	uri, err := b.bridge.Matrix.GenerateContentURI(t.Context(), media)
	if err != nil {
		t.Fatal(err)
	}
	if err := b.send(sent(dm, "m1", alice, 1, &event.MessageEventContent{MsgType: event.MsgImage, Body: "look",
		FileName: "photo.jpg", URL: uri, Info: &event.FileInfo{MimeType: "image/jpeg", Width: 4, Height: 3}})); err != nil {
		t.Fatal(err)
	}
	got, err := b.read(t.Context(), dm)
	if err != nil || len(got.parts) != 1 {
		t.Fatalf("parts %+v, %v; want one", got.parts, err)
	}
	var content event.MessageEventContent
	if err := json.Unmarshal([]byte(got.parts[0].MediaJson), &content); err != nil {
		t.Fatal(err)
	}
	fetched, err := b.bridge.Matrix.ParseContentURI(t.Context(), content.URL)
	if got.parts[0].Text != "look" || err != nil || string(fetched) != string(media) ||
		content.FileName != "photo.jpg" || content.MsgType != event.MsgImage || content.Info.Width != 4 {
		t.Errorf("text %q, media %+v naming %q (%v); want the caption and the photo", got.parts[0].Text, content,
			fetched, err)
	}
}

// reacted is a sender's reaction to a message. A network whose senders react once to a message gives no emoji id.
func reacted(msg networkid.MessageID, sender bridgev2.EventSender, n int, emojiID networkid.EmojiID,
	emoji string,
) *simplevent.Reaction {
	return &simplevent.Reaction{EventMeta: in(dm, bridgev2.RemoteEventReaction, sender, n), TargetMessage: msg,
		EmojiID: emojiID, Emoji: emoji}
}

// unreacted is a sender taking their reaction to a message back.
func unreacted(msg networkid.MessageID, sender bridgev2.EventSender, n int,
	emojiID networkid.EmojiID,
) *simplevent.Reaction {
	return &simplevent.Reaction{EventMeta: in(dm, bridgev2.RemoteEventReactionRemove, sender, n), TargetMessage: msg,
		EmojiID: emojiID}
}

// reaction is the row of a sender's reaction to m1 at their nth time.
func reaction(sender bridgev2.EventSender, n int, emojiID networkid.EmojiID, emoji string) coredb.Reaction {
	return coredb.Reaction{SourceID: "m1", Sender: string(sender.Sender), EmojiID: string(emojiID), Emoji: emoji,
		Ts: at(n).UnixMilli()}
}

func TestReactionsBecomeRowsOfTheirChat(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		events []bridgev2.RemoteEvent
		want   []coredb.Reaction
	}{
		"a contact's reaction": {
			events: []bridgev2.RemoteEvent{reacted("m1", alice, 2, "", "👍")},
			want:   []coredb.Reaction{reaction(alice, 2, "", "👍")},
		},
		"the user's reaction from another device": {
			events: []bridgev2.RemoteEvent{reacted("m1", me, 2, "", "😂")},
			want:   []coredb.Reaction{reaction(me, 2, "", "😂")},
		},
		"a sender's new reaction replaces theirs": {
			events: []bridgev2.RemoteEvent{reacted("m1", alice, 2, "", "👍"), reacted("m1", alice, 3, "", "😂")},
			want:   []coredb.Reaction{reaction(alice, 3, "", "😂")},
		},
		"a reaction taken back": {
			events: []bridgev2.RemoteEvent{reacted("m1", alice, 2, "", "👍"), unreacted("m1", alice, 3, "")},
		},
		// Where a sender may react more than once, bridgev2 keeps no emoji of the network's: the row's is the
		// reaction's key, to which bridgev2 adds the emoji variation selector.
		"on a network where a sender reacts more than once, the reaction taken back alone goes": {
			events: []bridgev2.RemoteEvent{reacted("m1", alice, 2, "👍", "👍"), reacted("m1", alice, 3, "😂", "😂"),
				unreacted("m1", alice, 4, "👍")},
			want: []coredb.Reaction{reaction(alice, 3, "😂", "😂")},
		},
		"on a network where a sender reacts more than once, each reaction is kept": {
			events: []bridgev2.RemoteEvent{reacted("m1", alice, 2, "👍", "👍"), reacted("m1", alice, 3, "😂", "😂")},
			want:   []coredb.Reaction{reaction(alice, 2, "👍", "👍️"), reaction(alice, 3, "😂", "😂")},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), &world{})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.send(sent(dm, "m1", alice, 1, text("hi"))); err != nil {
				t.Fatal(err)
			}
			if err := b.send(tc.events...); err != nil {
				t.Fatal(err)
			}
			got, err := b.read(t.Context(), dm)
			if err != nil || !reflect.DeepEqual(got.reactions, tc.want) {
				t.Errorf("reactions %+v, %v; want %+v", got.reactions, err, tc.want)
			}
		})
	}
}
