package bridge

import (
	"encoding/json"
	"reflect"
	"testing"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/simplevent"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/sqlitetest"
)

// A reply keeps the copy of its target that it carries, whether it arrives live or in history: its sender, a contact
// or the user, and its content as a part's own would be held, a media copy's kind and caption without the media. A
// copy that does not decode is none, and the reply still arrives. A reply deleted for everyone keeps no copy.
func TestAReplyKeepsTheCopyOfItsTargetItCarries(t *testing.T) {
	t.Parallel()
	photo := stored(t, &event.MessageEventContent{MsgType: event.MsgImage, FileName: "image.jpg",
		Info: &event.FileInfo{MimeType: "image/jpeg"}})
	sticker := stored(t, &event.MessageEventContent{MsgType: event.CapMsgSticker, FileName: "sticker.webp",
		Info: &event.FileInfo{MimeType: "image/webp"}})
	reply := with(own("m2", 2, "hello"), func(m *coredb.Message) { m.ReplyTo = "m1" })
	fromAlice := func(text string) func(*coredb.Message) {
		return func(m *coredb.Message) { m.QuoteSender, m.QuoteText = string(alice.Sender), text }
	}
	for name, tc := range map[string]struct {
		from    bridgev2.EventSender
		sender  any // the copy's sender, as the connector gives it
		content any // the copy's content, as the connector gives it
		history bool
		removed bool
		want    coredb.Message
	}{
		"a copy of a contact's text": {
			from: me, sender: ghostID(alice.Sender), content: text("hi"),
			want: with(reply, fromAlice("hi")),
		},
		"a copy of formatted text keeps its text": {
			from: me, sender: ghostID(alice.Sender), content: &event.MessageEventContent{MsgType: event.MsgText,
				Body: "bold", Format: event.FormatHTML, FormattedBody: "<b>bold</b>"},
			want: with(reply, fromAlice("bold")),
		},
		"a copy of the user's own message": {
			from: alice, sender: UserID, content: text("hi"),
			want: with(received("m2", 2, "hello"), func(m *coredb.Message) {
				m.ReplyTo, m.QuoteFromMe, m.QuoteText = "m1", true, "hi"
			}),
		},
		"a copy of a photo keeps its kind and caption": {
			from: me, sender: ghostID(alice.Sender), content: &event.MessageEventContent{MsgType: event.MsgImage,
				Body: "look", FileName: "image.jpg", Info: &event.FileInfo{MimeType: "image/jpeg"}},
			want: with(reply, func(m *coredb.Message) {
				fromAlice("look")(m)
				m.QuoteMediaJson = photo
			}),
		},
		"a copy of a sticker keeps its kind": {
			from: me, sender: ghostID(alice.Sender), content: &event.MessageEventContent{MsgType: event.CapMsgSticker,
				Body: "sticker.webp", FileName: "sticker.webp", Info: &event.FileInfo{MimeType: "image/webp"}},
			want: with(reply, func(m *coredb.Message) {
				m.QuoteSender = string(alice.Sender)
				m.QuoteMediaJson = sticker
			}),
		},
		"a copy from no one this side knows": {
			from: me, sender: "@someone:example.org", content: text("hi"),
			want: with(reply, func(m *coredb.Message) { m.QuoteText = "hi" }),
		},
		"a copy that does not decode is none": {
			from: me, sender: ghostID(alice.Sender), content: "hi",
			want: reply,
		},
		"a copy in history": {
			from: me, sender: ghostID(alice.Sender), content: text("hi"), history: true,
			want: with(reply, fromAlice("hi")),
		},
		"a reply deleted for everyone keeps no copy": {
			from: me, sender: ghostID(alice.Sender), content: text("hi"), removed: true,
			want: with(own("m2", 2, ""), func(m *coredb.Message) { m.ReplyTo, m.Deleted = "m1", true }),
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got := replyArrives(t, tc.from, map[string]any{"sender": tc.sender, "content": tc.content}, tc.history,
				tc.removed)
			if want := []coredb.Message{tc.want}; !reflect.DeepEqual(got, want) {
				t.Errorf("parts %+v; want %+v", got, want)
			}
		})
	}
}

// stored is a media copy's content as a row's quote_media_json holds it.
func stored(t *testing.T, c *event.MessageEventContent) string {
	media, err := json.Marshal(c)
	if err != nil {
		t.Fatal(err)
	}
	return string(media)
}

// replyArrives is the parts of a chat in which a sender's reply m2, to a message m1 the chat lacks, arrived at their
// second time, live or in history, with carried as its copy of m1; then, if deleted, was deleted for everyone.
func replyArrives(t *testing.T, from bridgev2.EventSender, carried map[string]any, history, deleted bool,
) []coredb.Message {
	converted := quoting("m1", sent(dm, "m2", from, 2, text("hello"))).Data
	converted.Parts[0].Extra = map[string]any{QuoteKey: carried}
	n := &network{}
	var events []bridgev2.RemoteEvent
	if history {
		n.info = bridgev2.ChatInfo{CanBackfill: true}
		n.history = bridgev2.FetchMessagesResponse{Messages: []*bridgev2.BackfillMessage{{ID: "m2", Sender: from,
			Timestamp: at(2), ConvertedMessage: converted}}}
		// The chat is made, and backfilled, as the network syncs it.
		events = append(events, resynced(dm, 0, bridgev2.ChatInfo{CanBackfill: true}))
	} else {
		events = append(events, &simplevent.PreConvertedMessage{
			EventMeta: in(dm, bridgev2.RemoteEventMessage, from, 2), ID: "m2", Data: converted})
	}
	if deleted {
		events = append(events, removed(dm, "m2", from, 3))
	}
	b, err := start(t.Context(), coreSQLite.Open(t), sqlitetest.Empty.Open(t), n)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	if err := b.send(events...); err != nil {
		t.Fatal(err)
	}
	got, err := b.read(t.Context(), dm)
	if err != nil {
		t.Fatal(err)
	}
	return got.parts
}

// A connector fetches the message a reply replies to, to send the reply with a copy of it, and is answered from the
// part's row: its text and markup, or a media part's caption, else its file name, with its media's kind. A part the
// chat lacks, one deleted for everyone, one in another chat and an event that names no part are not found.
func TestAConnectorFetchesAPartsEventFromItsRow(t *testing.T) {
	t.Parallel()
	b, err := start(t.Context(), coreSQLite.Open(t), sqlitetest.Empty.Open(t), &network{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	uri, err := b.bridge.Matrix.GenerateContentURI(t.Context(), []byte("photo-1"))
	if err != nil {
		t.Fatal(err)
	}
	photo := func(caption string) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgImage, Body: caption, FileName: "photo.jpg", URL: uri,
			Info: &event.FileInfo{MimeType: "image/jpeg"}}
	}
	if err := b.send(sent(dm, "m1", alice, 1, &event.MessageEventContent{MsgType: event.MsgText, Body: "bold",
		Format: event.FormatHTML, FormattedBody: "<b>bold</b>"}), sent(dm, "m2", alice, 2, photo("look")),
		sent(dm, "m3", alice, 3, photo("photo.jpg")), sent(dm, "m4", alice, 4, text("gone")),
		removed(dm, "m4", alice, 5)); err != nil {
		t.Fatal(err)
	}
	got, err := b.read(t.Context(), dm)
	if err != nil {
		t.Fatal(err)
	}
	chat := got.chat.ID
	room := roomID(chat)
	held := func(body string) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgImage, Body: body, FileName: "photo.jpg", URL: uri,
			Info: &event.FileInfo{MimeType: "image/jpeg"}}
	}
	for name, tc := range map[string]struct {
		evt  id.EventID
		want *event.MessageEventContent
	}{
		"formatted text": {evt: partEventID(chat, "m1", ""), want: &event.MessageEventContent{
			MsgType: event.MsgText, Body: "bold", Format: event.FormatHTML, FormattedBody: "<b>bold</b>"}},
		"a photo by its caption":      {evt: partEventID(chat, "m2", ""), want: held("look")},
		"a photo by its file name":    {evt: partEventID(chat, "m3", ""), want: held("photo.jpg")},
		"a part deleted for everyone": {evt: partEventID(chat, "m4", "")},
		"a part the chat lacks":       {evt: partEventID(chat, "m9", "")},
		"a part in another chat":      {evt: partEventID(chat+1, "m1", "")},
		"no part":                     {evt: otherEventID()},
	} {
		t.Run(name, func(t *testing.T) {
			evt, err := b.bridge.Bot.GetEvent(t.Context(), room, tc.evt)
			if err != nil {
				t.Fatal(err)
			}
			if tc.want == nil {
				if evt != nil {
					t.Errorf("found %+v; want none", evt)
				}
				return
			}
			// The content as it encodes, which is how a connector reads it.
			want, err := json.Marshal(tc.want)
			if err != nil {
				t.Fatal(err)
			}
			if evt == nil || evt.RoomID != room || evt.ID != tc.evt {
				t.Fatalf("found %+v; want %s in %s", evt, want, room)
			}
			found, err := json.Marshal(evt.Content.AsMessage())
			if err != nil || string(found) != string(want) {
				t.Errorf("found %s (%v); want %s", found, err, want)
			}
		})
	}
}
