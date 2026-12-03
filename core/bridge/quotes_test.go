package bridge

import (
	"cmp"
	"encoding/json"
	"reflect"
	"slices"
	"testing"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/harness/templates"
)

// A reply keeps the copy of its target that it carries, whether it arrives live or in history: its sender, a contact
// or the user, and its content as a part's own would be held, a media copy's kind and caption without the media. A
// copy whose sender the network did not name keeps no sender. A reply deleted for everyone keeps no copy.
func TestAReplyKeepsTheCopyOfItsTargetItCarries(t *testing.T) {
	t.Parallel()
	photo := encodeQuoteMedia(t, &event.MessageEventContent{MsgType: event.MsgImage, FileName: "image.jpg",
		Info: &event.FileInfo{MimeType: "image/jpeg"}})
	sticker := encodeQuoteMedia(t, &event.MessageEventContent{MsgType: event.CapMsgSticker, FileName: "sticker.webp",
		Info: &event.FileInfo{MimeType: "image/webp"}})
	reply := changeRow(expectOwnRow("m2", 2, "hello"), func(m *coredb.Message) { m.ReplyTo = "m1" })
	fromAlice := func(text string) func(*coredb.Message) {
		return func(m *coredb.Message) { m.QuoteSender, m.QuoteText = string(alice.Sender), text }
	}
	for name, tc := range map[string]struct {
		chat    networkid.PortalKey // dm when zero
		from    bridgev2.EventSender
		copied  carried
		history bool
		then    []bridgev2.RemoteEvent
		want    coredb.Message
	}{
		"a copy of a contact's text": {
			from: me, copied: carried{alice, makeText("hi")},
			want: changeRow(reply, fromAlice("hi")),
		},
		"a copy of formatted text keeps its text": {
			from: me, copied: carried{alice, &event.MessageEventContent{MsgType: event.MsgText, Body: "bold",
				Format: event.FormatHTML, FormattedBody: "<b>bold</b>"}},
			want: changeRow(reply, fromAlice("bold")),
		},
		"a copy of the user's own message": {
			from: alice, copied: carried{me, makeText("hi")},
			want: changeRow(expectReceivedRow("m2", 2, "hello"), func(m *coredb.Message) {
				m.ReplyTo, m.QuoteFromMe, m.QuoteText = "m1", true, "hi"
			}),
		},
		"a copy of a photo keeps its kind and caption": {
			from: me, copied: carried{alice, &event.MessageEventContent{MsgType: event.MsgImage, Body: "look",
				FileName: "image.jpg", Info: &event.FileInfo{MimeType: "image/jpeg"}}},
			want: changeRow(reply, func(m *coredb.Message) {
				fromAlice("look")(m)
				m.QuoteMediaJson = photo
			}),
		},
		"a copy of a sticker keeps its kind": {
			from: me, copied: carried{alice, &event.MessageEventContent{MsgType: event.CapMsgSticker,
				Body: "sticker.webp", FileName: "sticker.webp", Info: &event.FileInfo{MimeType: "image/webp"}}},
			want: changeRow(reply, func(m *coredb.Message) {
				m.QuoteSender = string(alice.Sender)
				m.QuoteMediaJson = sticker
			}),
		},
		"a copy in a group, of a contact the network also names by a login they lack": {
			chat: family, from: me, copied: carried{bridgev2.EventSender{Sender: alice.Sender, SenderLogin: "alice"},
				makeText("hi")},
			want: changeRow(reply, fromAlice("hi")),
		},
		"a copy whose sender the network did not name": {
			from: me, copied: carried{bridgev2.EventSender{}, makeText("hi")},
			want: changeRow(reply, func(m *coredb.Message) { m.QuoteText = "hi" }),
		},
		"a copy in history": {
			from: me, copied: carried{alice, makeText("hi")}, history: true,
			want: changeRow(reply, fromAlice("hi")),
		},
		"a reply deleted for everyone keeps no copy and quotes nothing": {
			from: me, copied: carried{alice, makeText("hi")}, then: []bridgev2.RemoteEvent{makeRemoval(dm, "m2", me, 3)},
			want: changeRow(expectOwnRow("m2", 2, ""), func(m *coredb.Message) { m.Deleted = true }),
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got := receiveReplyWithCopy(t, cmp.Or(tc.chat, dm), tc.from, tc.copied, tc.history, tc.then...)
			if want := []coredb.Message{tc.want}; !reflect.DeepEqual(got, want) {
				t.Errorf("parts %+v; want %+v", got, want)
			}
		})
	}
}

// A message deleted for everyone leaves no copy of it on the device: a reply that carried one keeps none once its
// target is deleted, whether the target arrived after the reply or never reached the device, and whether the reply
// came live or in history. A reply keeps its copy when another message is deleted, held or not.
func TestAMessageDeletedForEveryoneLeavesNoCopyInItsReplies(t *testing.T) {
	t.Parallel()
	forgot := changeRow(expectOwnRow("m2", 2, "hello"), func(m *coredb.Message) { m.ReplyTo = "m1" })
	kept := changeRow(forgot, func(m *coredb.Message) { m.QuoteSender, m.QuoteText = string(alice.Sender), "hi" })
	for name, tc := range map[string]struct {
		held    bool // the target arrives after the reply; else the device never holds it
		history bool // the reply comes in history
		deleted networkid.MessageID
		want    coredb.Message
	}{
		"its target":      {held: true, deleted: "m1", want: forgot},
		"another message": {held: true, deleted: "m3", want: kept},
		"its target, which never reached the device":                    {deleted: "m1", want: forgot},
		"its target, which never reached the device, quoted in history": {history: true, deleted: "m1", want: forgot},
		"another message, which never reached the device":               {deleted: "m4", want: kept},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			var then []bridgev2.RemoteEvent
			if tc.held {
				then = append(then, makeMessage(dm, "m1", alice, 1, makeText("hi")))
			}
			then = append(then, makeMessage(dm, "m3", alice, 3, makeText("bye")), makeRemoval(dm, tc.deleted, alice, 4))
			got := receiveReplyWithCopy(t, dm, me, carried{alice, makeText("hi")}, tc.history, then...)
			i := slices.IndexFunc(got, func(m coredb.Message) bool { return m.SourceID == formatSourceID("m2") })
			if i < 0 || !reflect.DeepEqual(got[i], tc.want) {
				t.Errorf("parts %+v; want the reply %+v", got, tc.want)
			}
		})
	}
}

// A reply that arrives after its target was deleted for everyone keeps no copy of it, live or in a gap fill of
// history the reply predates: what the target's sender deleted never reaches the device again.
func TestAReplyToAMessageDeletedForEveryoneKeepsNoCopy(t *testing.T) {
	t.Parallel()
	for name, history := range map[string]bool{"live": false, "in history": true} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			n := &world{}
			b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), n)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi")), makeRemoval(dm, "m1", alice, 3)); err != nil {
				t.Fatal(err)
			}
			reply := makeReplyWithCopy(dm, me, 4, carried{alice, makeText("hi")})
			if history {
				// The reply, sent before the delete, comes in the history the network fills the gap with.
				reply = makeReplyWithCopy(dm, me, 2, carried{alice, makeText("hi")})
				n.history = bridgev2.FetchMessagesResponse{Messages: []*bridgev2.BackfillMessage{{ID: "m2", Sender: me,
					Timestamp: deriveEventTime(2), ConvertedMessage: reply.Data}}}
				resync := makeChatResync(dm, 5, bridgev2.ChatInfo{CanBackfill: true})
				resync.LatestMessageTS = deriveEventTime(5)
				err = b.send(resync)
			} else {
				err = b.send(reply)
			}
			if err != nil {
				t.Fatal(err)
			}
			got, err := b.readChatRows(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			want := changeRow(expectOwnRow("m2", 2, "hello"), func(m *coredb.Message) {
				m.ReplyTo, m.SortTs = "m1", reply.Timestamp.UnixMilli()
			})
			i := slices.IndexFunc(got.parts, func(m coredb.Message) bool { return m.SourceID == formatSourceID("m2") })
			if i < 0 || !reflect.DeepEqual(got.parts[i], want) {
				t.Errorf("parts %+v; want the reply %+v", got.parts, want)
			}
		})
	}
}

// A copy whose sender the network did not name makes bridgev2 no ghost: there is no one to name.
func TestACopyWithNoSenderMakesNoGhost(t *testing.T) {
	t.Parallel()
	b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), &world{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	if err := b.send(makeReplyWithCopy(dm, me, 2, carried{bridgev2.EventSender{}, makeText("hi")})); err != nil {
		t.Fatal(err)
	}
	ghost, err := b.bridge.GetExistingGhostByID(t.Context(), "")
	if err != nil || ghost != nil {
		t.Errorf("bridgev2 holds %+v (%v); want no ghost without an id", ghost, err)
	}
}

// encodeQuoteMedia encodes a media copy's content as a row's quote_media_json holds it.
func encodeQuoteMedia(t *testing.T, c *event.MessageEventContent) string {
	media, err := json.Marshal(c)
	if err != nil {
		t.Fatal(err)
	}
	return string(media)
}

// carried is the copy of its target that a reply carries, as a connector converts it: who sent the target, and its
// content.
type carried struct {
	by      bridgev2.EventSender
	content *event.MessageEventContent
}

// makeReplyWithCopy returns a sender's reply m2 "hello", at their nth time, to the message m1, carrying its copy of m1.
func makeReplyWithCopy(chat networkid.PortalKey, from bridgev2.EventSender, n int,
	copied carried,
) *simplevent.PreConvertedMessage {
	reply := quoteMessage("m1", makeMessage(chat, "m2", from, n, makeText("hello")))
	reply.Data.ReplyToUser, reply.Data.ReplyToLogin = copied.by.Sender, copied.by.SenderLogin
	reply.Data.ReplyToQuote = copied.content
	return reply
}

// receiveReplyWithCopy returns the parts of a chat in which a sender's reply m2, to a message m1 the chat lacks,
// arrived at their second time, live or in history, carrying its copy of m1; then the network sent the events then.
func receiveReplyWithCopy(t *testing.T, chat networkid.PortalKey, from bridgev2.EventSender, copied carried,
	history bool, then ...bridgev2.RemoteEvent,
) []coredb.Message {
	converted := makeReplyWithCopy(chat, from, 2, copied).Data
	n := &world{}
	var events []bridgev2.RemoteEvent
	if history {
		n.info = bridgev2.ChatInfo{CanBackfill: true}
		n.history = bridgev2.FetchMessagesResponse{Messages: []*bridgev2.BackfillMessage{{ID: "m2", Sender: from,
			Timestamp: deriveEventTime(2), ConvertedMessage: converted}}}
		// The chat is made, and backfilled, as the network syncs it.
		events = append(events, makeChatResync(chat, 0, bridgev2.ChatInfo{CanBackfill: true}))
	} else {
		events = append(events, &simplevent.PreConvertedMessage{
			EventMeta: makeEventMeta(chat, bridgev2.RemoteEventMessage, from, 2), ID: "m2", Data: converted})
	}
	b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), n)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	if err := b.send(append(events, then...)...); err != nil {
		t.Fatal(err)
	}
	got, err := b.readChatRows(t.Context(), chat)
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
	b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), &world{})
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
	if err := b.send(makeMessage(dm, "m1", alice, 1, &event.MessageEventContent{MsgType: event.MsgText, Body: "bold",
		Format: event.FormatHTML, FormattedBody: "<b>bold</b>"}), makeMessage(dm, "m2", alice, 2, photo("look")),
		makeMessage(dm, "m3", alice, 3, photo("photo.jpg")), makeMessage(dm, "m4", alice, 4, makeText("gone")),
		makeRemoval(dm, "m4", alice, 5)); err != nil {
		t.Fatal(err)
	}
	got, err := b.readChatRows(t.Context(), dm)
	if err != nil {
		t.Fatal(err)
	}
	chat := got.chat.ID
	room := formatChatRoomID(chat)
	held := func(body string) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgImage, Body: body, FileName: "photo.jpg", URL: uri,
			Info: &event.FileInfo{MimeType: "image/jpeg"}}
	}
	for name, tc := range map[string]struct {
		evt  id.EventID
		want *event.MessageEventContent
	}{
		"formatted text": {evt: formatPartEventID(chat, "m1", ""), want: &event.MessageEventContent{
			MsgType: event.MsgText, Body: "bold", Format: event.FormatHTML, FormattedBody: "<b>bold</b>"}},
		"a photo by its caption":      {evt: formatPartEventID(chat, "m2", ""), want: held("look")},
		"a photo by its file name":    {evt: formatPartEventID(chat, "m3", ""), want: held("photo.jpg")},
		"a part deleted for everyone": {evt: formatPartEventID(chat, "m4", "")},
		"a part the chat lacks":       {evt: formatPartEventID(chat, "m9", "")},
		"a part in another chat":      {evt: formatPartEventID(chat+1, "m1", "")},
		"no part":                     {evt: generateUnkeyedEventID()},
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
