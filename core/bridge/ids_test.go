package bridge

import (
	"reflect"
	"testing"

	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/harness/templates"
)

// awkward is a network id with what ids are made of: separators, slashes, spaces, colons and an emoji.
const awkward = "3EB0.A/B+C=:d e👍"

// Each id this side mints names, where bridgev2 hands it back, what it was minted for: a portal's room, a message
// part's event, a reaction's, a ghost, all of awkward network ids, as the rows bridgev2's later calls write show.
func TestEachIDThisSideMintsNamesWhatItWasMintedFor(t *testing.T) {
	t.Parallel()
	contact := bridgev2.EventSender{Sender: awkward}
	shared, own := networkid.PortalKey{ID: awkward}, networkid.PortalKey{ID: awkward, Receiver: login}
	part := coredb.Message{SourceID: formatSourceID(awkward), Part: awkward, SortTs: deriveEventTime(1).UnixMilli(),
		Sender: awkward,
		Text:   "hi", Status: statusDelivered}
	reactionTo := func(key networkid.PortalKey, t bridgev2.RemoteEventType, n int) *simplevent.Reaction {
		return &simplevent.Reaction{EventMeta: makeEventMeta(key, t, contact, n), TargetMessage: awkward, EmojiID: awkward,
			Emoji: "😂"}
	}
	for name, tc := range map[string]struct {
		key networkid.PortalKey
		// events follow the contact's message, of one part, at their first time.
		events    []bridgev2.RemoteEvent
		parts     []coredb.Message
		reactions []coredb.Reaction
	}{
		"a shared portal's message":      {key: shared, parts: []coredb.Message{part}},
		"a login's own portal's message": {key: own, parts: []coredb.Message{part}},
		"the message's edit": {
			key: own, events: []bridgev2.RemoteEvent{makeEdit(own, awkward, contact, 2, "hello")},
			parts: []coredb.Message{changeRow(part, func(m *coredb.Message) {
				m.Text, m.EditedTs = "hello", deriveEventTime(2).UnixMilli()
			})},
		},
		"the message's delete": {
			key: own, events: []bridgev2.RemoteEvent{makeRemoval(own, awkward, contact, 2)},
			parts: []coredb.Message{changeRow(part, func(m *coredb.Message) { m.Text, m.Deleted = "", true })},
		},
		"a reaction to the message": {
			key: own, events: []bridgev2.RemoteEvent{reactionTo(own, bridgev2.RemoteEventReaction, 2)},
			parts: []coredb.Message{part}, reactions: []coredb.Reaction{{SourceID: awkward, Sender: awkward,
				EmojiID: awkward, Emoji: "😂", Ts: deriveEventTime(2).UnixMilli()}},
		},
		"the reaction taken back": {
			key: own, events: []bridgev2.RemoteEvent{reactionTo(own, bridgev2.RemoteEventReaction, 2),
				reactionTo(own, bridgev2.RemoteEventReactionRemove, 3)},
			parts: []coredb.Message{part},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), &world{})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			message := &simplevent.PreConvertedMessage{EventMeta: makeEventMeta(tc.key, bridgev2.RemoteEventMessage, contact, 1),
				ID: awkward, Data: &bridgev2.ConvertedMessage{Parts: []*bridgev2.ConvertedMessagePart{{ID: awkward,
					Type: event.EventMessage, Content: makeText("hi")}}}}
			if err := b.send(append([]bridgev2.RemoteEvent{message}, tc.events...)...); err != nil {
				t.Fatal(err)
			}
			got, err := b.readChatRows(t.Context(), tc.key)
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(got.parts, tc.parts) || !reflect.DeepEqual(got.reactions, tc.reactions) {
				t.Errorf("parts %+v, reactions %+v; want %+v, %+v", got.parts, got.reactions, tc.parts, tc.reactions)
			}
		})
	}
}

// The user's message has a delivery receipt for each event id: only its own part's moves it to delivered. An id
// another server minted, one this side mints for what no row is keyed by, and its part's id cut short name nothing.
func TestAnEventIDThisSideNeverMintedForAPartNamesNone(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		// evt is the event id, given the user's part's own and its room.
		evt  func(c *Connector, part id.EventID, room id.RoomID) id.EventID
		want coredb.Message
	}{
		"the part's own event": {
			evt:  func(_ *Connector, part id.EventID, _ id.RoomID) id.EventID { return part },
			want: changeRow(expectOwnRow("m1", 1, "hi"), func(m *coredb.Message) { m.Status = statusDelivered }),
		},
		"another server's event": {
			evt:  func(*Connector, id.EventID, id.RoomID) id.EventID { return "$abc:example.org" },
			want: expectOwnRow("m1", 1, "hi"),
		},
		"an event no row is keyed by": {
			evt: func(c *Connector, _ id.EventID, room id.RoomID) id.EventID {
				return c.GenerateReactionEventID(room, nil, "alice", "")
			},
			want: expectOwnRow("m1", 1, "hi"),
		},
		"the part's event cut short": {
			evt:  func(_ *Connector, part id.EventID, _ id.RoomID) id.EventID { return part[:len(part)-1] },
			want: expectOwnRow("m1", 1, "hi"),
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), &world{})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.send(makeMessage(dm, "m1", me, 1, makeText("hi"))); err != nil {
				t.Fatal(err)
			}
			portal, err := b.bridge.GetExistingPortalByKey(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			part := b.matrix.GenerateDeterministicEventID(portal.MXID, dm, "m1", "")
			b.matrix.SendMessageStatus(t.Context(), &bridgev2.MessageStatus{Status: event.MessageStatusSuccess,
				DeliveredTo: []id.UserID{b.matrix.FormatGhostMXID("alice")}},
				&bridgev2.MessageStatusEventInfo{RoomID: portal.MXID, SourceEventID: tc.evt(b.matrix, part, portal.MXID)})
			got, err := b.readChatRows(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			if want := []coredb.Message{tc.want}; !reflect.DeepEqual(got.parts, want) {
				t.Errorf("parts %+v; want %+v", got.parts, want)
			}
		})
	}
}

// What this side never minted, bridgev2's calls read as no room, portal, ghost or media of its: another server's, the
// user, the bridge bot, and a portal of no id.
func TestAnIDThisSideNeverMintedNamesNothing(t *testing.T) {
	t.Parallel()
	c := &Connector{}
	for name, ours := range map[string]func() bool{
		"another server's room": func() bool {
			_, err := c.BatchSend(t.Context(), "!42:example.org", &mautrix.ReqBeeperBatchSend{}, nil)
			return err == nil
		},
		"a portal's room, before it is a chat's": func() bool {
			room := c.GenerateDeterministicRoomID(networkid.PortalKey{ID: "x"})
			_, err := c.BatchSend(t.Context(), room, &mautrix.ReqBeeperBatchSend{}, nil)
			return err == nil
		},
		"a portal of no portal id": func() bool {
			room := c.GenerateDeterministicRoomID(networkid.PortalKey{})
			_, err := c.BotIntent().CreateRoom(t.Context(), &mautrix.ReqCreateRoom{BeeperLocalRoomID: room})
			return err == nil
		},
		"the user":       func() bool { _, ok := c.ParseGhostMXID(UserID); return ok },
		"the bridge bot": func() bool { _, ok := c.ParseGhostMXID(c.BotIntent().GetMXID()); return ok },
		"another server's ghost": func() bool {
			_, ok := c.ParseGhostMXID(id.NewUserID("ghost_a", "example.org"))
			return ok
		},
		"another server's media": func() bool {
			_, err := c.ParseContentURI(t.Context(), "mxc://example.org/x")
			return err == nil
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if ours() {
				t.Error("an id this side never minted was read as one it did")
			}
		})
	}
}

// A ghost's user id and the network's media's content URI read back as what they were minted for, through the calls
// bridgev2 makes for each.
func TestAGhostAndTheNetworksMediaReadBack(t *testing.T) {
	t.Parallel()
	c := &Connector{}
	if user, ok := c.ParseGhostMXID(c.FormatGhostMXID(awkward)); !ok || user != awkward {
		t.Errorf("ghost %q, %t; want %q", user, ok, awkward)
	}
	uri, err := c.GenerateContentURI(t.Context(), networkid.MediaID(awkward))
	if err != nil {
		t.Fatal(err)
	}
	if media, err := c.ParseContentURI(t.Context(), uri); err != nil || string(media) != awkward {
		t.Errorf("media %q (%v); want %q", media, err, awkward)
	}
}
