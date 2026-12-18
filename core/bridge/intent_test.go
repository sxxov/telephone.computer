package bridge

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"google.golang.org/protobuf/proto"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge/markup"
	"telephone.computer/core/harness/network"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/sensitive"
)

// makeReadReceipt returns a sender's read of a chat up to a message, on any of their devices.
func makeReadReceipt(msg networkid.MessageID, sender bridgev2.EventSender, n int) *simplevent.Receipt {
	return &simplevent.Receipt{EventMeta: makeEventMeta(dm, bridgev2.RemoteEventReadReceipt, sender, n), LastTarget: msg}
}

// makeDeliveryReceipt returns a contact's device receiving the user's message.
func makeDeliveryReceipt(msg networkid.MessageID, sender bridgev2.EventSender, n int) *simplevent.Receipt {
	return &simplevent.Receipt{EventMeta: makeEventMeta(dm, bridgev2.RemoteEventDeliveryReceipt, sender, n),
		Targets: []networkid.MessageID{msg}}
}

// makeMarkUnread returns the user marking the chat unread, or no longer, on any device.
func makeMarkUnread(unread bool, n int) *simplevent.MarkUnread {
	return &simplevent.MarkUnread{EventMeta: makeEventMeta(dm, bridgev2.RemoteEventMarkUnread, me, n), Unread: unread}
}

func TestReadsMoveTheChatsUnreadCountAndItsPartsStatus(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		events       []bridgev2.RemoteEvent
		statuses     []corev1.MessageStatus // of m1, m2 and m3, which Alice, Alice and the user sent
		unread       int64
		markedUnread bool
	}{
		"nothing read": {
			statuses: []corev1.MessageStatus{statusDelivered, statusDelivered, statusSent}, unread: 2,
		},
		"a read on another device up to the newest reads the chat": {
			events:   []bridgev2.RemoteEvent{makeReadReceipt("m2", me, 4)},
			statuses: []corev1.MessageStatus{statusRead, statusRead, statusSent},
		},
		"a read up to an older message leaves the newer unread": {
			events:   []bridgev2.RemoteEvent{makeReadReceipt("m1", me, 4)},
			statuses: []corev1.MessageStatus{statusRead, statusDelivered, statusSent}, unread: 1,
		},
		"the contact's device delivers the user's message": {
			events:   []bridgev2.RemoteEvent{makeDeliveryReceipt("m3", alice, 4)},
			statuses: []corev1.MessageStatus{statusDelivered, statusDelivered, statusDelivered}, unread: 2,
		},
		"the user marks the chat unread": {
			events:   []bridgev2.RemoteEvent{makeReadReceipt("m2", me, 4), makeMarkUnread(true, 5)},
			statuses: []corev1.MessageStatus{statusRead, statusRead, statusSent}, markedUnread: true,
		},
		"a read clears the mark": {
			events:   []bridgev2.RemoteEvent{makeMarkUnread(true, 4), makeReadReceipt("m2", me, 5)},
			statuses: []corev1.MessageStatus{statusRead, statusRead, statusSent},
		},
		"the user takes the mark back": {
			events:   []bridgev2.RemoteEvent{makeMarkUnread(true, 4), makeMarkUnread(false, 5)},
			statuses: []corev1.MessageStatus{statusDelivered, statusDelivered, statusSent}, unread: 2,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			dmType := database.RoomTypeDM
			b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t),
				&world{info: bridgev2.ChatInfo{Type: &dmType}})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			// The user's message, sent on the network before Alice's arrived, is the newest here: it reads nothing.
			if err := b.send(makeMessage(dm, "m3", me, 0, makeText("c")), makeMessage(dm, "m1", alice, 1, makeText("a")),
				makeMessage(dm, "m2", alice, 2, makeText("b"))); err != nil {
				t.Fatal(err)
			}
			if err := b.send(tc.events...); err != nil {
				t.Fatal(err)
			}
			got, err := b.readChatRows(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			statuses := make([]corev1.MessageStatus, len(got.parts))
			for i, p := range got.parts {
				statuses[i] = p.Status
			}
			// The parts are oldest first: m3, m1, m2.
			want := []corev1.MessageStatus{tc.statuses[2], tc.statuses[0], tc.statuses[1]}
			if !reflect.DeepEqual(statuses, want) || got.chat.Unread != tc.unread ||
				got.chat.MarkedUnread != tc.markedUnread {
				t.Errorf("statuses %v, %d unread, marked %t; want %v, %d, %t", statuses, got.chat.Unread,
					got.chat.MarkedUnread, want, tc.unread, tc.markedUnread)
			}
		})
	}
}

// A delivery that fails to record is logged, and the line holds none of the message: not its body, its id or the
// contact's id. bridgev2's event ids hold the message's ids, so this test, not the content analyzer, keeps them out.
func TestADeliveryThatFailsToRecordLogsNoneOfTheMessage(t *testing.T) {
	t.Parallel()
	side := sink.New(t)
	s := coreSQLite.Open(t)
	dmType := database.RoomTypeDM
	b, err := startLogging(t.Context(), s, network.Database.Open(t), &world{info: bridgev2.ChatInfo{Type: &dmType}},
		side)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	contact := bridgev2.EventSender{Sender: sink.Sentinel}
	if err := b.send(makeMessage(dm, sink.Sentinel, me, 1, makeText(sink.Sentinel))); err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	b.login.QueueRemoteEvent(makeDeliveryReceipt(sink.Sentinel, contact, 2))
	// The store is closed, so the write fails with sql.ErrDBClosed, which it wraps.
	sink.Clean(t, side,
		`"msg":"a delivery receipt was not recorded","err_class":["*fmt.wrapError","*errors.errorString"]}`)
}

// expectAliceReadRow returns the row of Alice's read up to a message, at her nth time.
func expectAliceReadRow(msg string, n int) coredb.Receipt {
	return coredb.Receipt{Reader: string(alice.Sender), Kind: string(event.ReceiptTypeRead), SourceID: msg,
		Ts: deriveEventTime(n).UnixMilli()}
}

// A contact's read is a receipt row. In a DM it reads the user's messages up to it too; in a group a message is read
// once every member has read it, which no row here knows, so the user's messages keep their status.
func TestAContactsReadIsAReceiptRow(t *testing.T) {
	t.Parallel()
	dmType := database.RoomTypeDM
	for name, tc := range map[string]struct {
		kind     *database.RoomType
		events   []bridgev2.RemoteEvent
		receipts []coredb.Receipt
		statuses []corev1.MessageStatus // of m1 and m2, which the user sent
	}{
		"nothing read": {kind: &dmType, statuses: []corev1.MessageStatus{statusSent, statusSent}},
		"a read up to the user's newest message, in a DM": {
			kind: &dmType, events: []bridgev2.RemoteEvent{makeReadReceipt("m2", alice, 3)},
			receipts: []coredb.Receipt{expectAliceReadRow("m2", 3)}, statuses: []corev1.MessageStatus{statusRead, statusRead},
		},
		"a read up to an older message, in a DM": {
			kind: &dmType, events: []bridgev2.RemoteEvent{makeReadReceipt("m1", alice, 3)},
			receipts: []coredb.Receipt{expectAliceReadRow("m1", 3)}, statuses: []corev1.MessageStatus{statusRead, statusSent},
		},
		"a read older than the one held moves nothing back": {
			kind: &dmType, events: []bridgev2.RemoteEvent{makeReadReceipt("m2", alice, 4), makeReadReceipt("m1", alice, 3)},
			receipts: []coredb.Receipt{expectAliceReadRow("m2", 4)}, statuses: []corev1.MessageStatus{statusRead, statusRead},
		},
		"a member's read, in a group": {
			events:   []bridgev2.RemoteEvent{makeReadReceipt("m2", alice, 3)},
			receipts: []coredb.Receipt{expectAliceReadRow("m2", 3)}, statuses: []corev1.MessageStatus{statusSent, statusSent},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t),
				&world{info: bridgev2.ChatInfo{Type: tc.kind}})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.send(append([]bridgev2.RemoteEvent{makeMessage(dm, "m1", me, 1, makeText("a")),
				makeMessage(dm, "m2", me, 2, makeText("b"))}, tc.events...)...); err != nil {
				t.Fatal(err)
			}
			got, err := b.readChatRows(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			statuses := make([]corev1.MessageStatus, len(got.parts))
			for i, p := range got.parts {
				statuses[i] = p.Status
			}
			if !reflect.DeepEqual(got.receipts, tc.receipts) || !reflect.DeepEqual(statuses, tc.statuses) {
				t.Errorf("receipts %+v, statuses %v; want %+v, %v", got.receipts, statuses, tc.receipts, tc.statuses)
			}
		})
	}
}

// makeChatResync returns the network sending a chat's info anew.
func makeChatResync(key networkid.PortalKey, n int, info bridgev2.ChatInfo) *simplevent.ChatResync {
	return &simplevent.ChatResync{EventMeta: makeEventMeta(key, bridgev2.RemoteEventChatResync, bridgev2.EventSender{}, n),
		ChatInfo: &info}
}

// tagChatInfo returns chat info whose user-local part tags the chat, and mutes it until a time unless that is zero.
func tagChatInfo(tag event.RoomTag, mutedUntil time.Time) bridgev2.ChatInfo {
	local := &bridgev2.UserLocalPortalInfo{Tag: &tag}
	if !mutedUntil.IsZero() {
		local.MutedUntil = &mutedUntil
	}
	return bridgev2.ChatInfo{UserLocal: local}
}

func TestAChatTakesItsRoomsNameKindAndFeatures(t *testing.T) {
	t.Parallel()
	name, renamed, dmType := "Family", "The family", database.RoomTypeDM
	features := event.RoomFeatures{MaxTextLength: 65536, Reply: event.CapLevelFullySupported,
		Edit: event.CapLevelFullySupported, Reaction: event.CapLevelFullySupported, ReactionCount: 1}
	for caseName, tc := range map[string]struct {
		key    networkid.PortalKey
		info   bridgev2.ChatInfo
		events []bridgev2.RemoteEvent
		title  string
		kind   string
		shared bool
	}{
		"a group, which the network says every member shares, is the chat of its receiver": {
			key: family, info: bridgev2.ChatInfo{Name: &name}, title: name, shared: true,
		},
		"a renamed group": {
			key: family, info: bridgev2.ChatInfo{Name: &name},
			events: []bridgev2.RemoteEvent{makeChatResync(family, 2, bridgev2.ChatInfo{Name: &renamed})}, title: renamed,
			shared: true,
		},
		"a DM, which the network says is the login's own, is not shared": {
			key: dm, info: bridgev2.ChatInfo{Type: &dmType}, kind: string(database.RoomTypeDM),
		},
	} {
		t.Run(caseName, func(t *testing.T) {
			t.Parallel()
			b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t),
				&world{info: tc.info, features: features})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.send(append([]bridgev2.RemoteEvent{makeMessage(tc.key, "m1", alice, 1, makeText("hi"))},
				tc.events...)...); err != nil {
				t.Fatal(err)
			}
			got, err := b.readChatRows(t.Context(), tc.key)
			if err != nil {
				t.Fatal(err)
			}
			var capabilities event.RoomFeatures
			if err := json.Unmarshal([]byte(got.chat.Capabilities), &capabilities); err != nil {
				t.Fatal(err)
			}
			if got.chat.Title != tc.title || got.chat.Kind != tc.kind || capabilities.GetID() != features.GetID() {
				t.Errorf("title %q, kind %q, capabilities %s; want %q, %q and the network's features", got.chat.Title,
					got.chat.Kind, got.chat.Capabilities, tc.title, tc.kind)
			}
			if got.chat.Shared != tc.shared {
				t.Errorf("shared %t; want %t, as the network says", got.chat.Shared, tc.shared)
			}
		})
	}
}

// A group two of the user's accounts are in is a chat per account, and its canonical id is the conversation's own: the
// same from either account's chat and from another user's account in it, so all of them share its suggestion targets.
// A direct chat's is each account's own. Each id is computed as the server computes it, from the chat row's shared bit
// and the portal id bridgev2 holds for the chat's room.
func TestAGroupsCanonicalIDIsTheSameFromEveryAccountInIt(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	// mine is the user's core, theirs another user's: each over its own core.sqlite and bridgev2 database.
	mine, err := start(ctx, coreSQLite.Open(t), network.Database.Open(t), &world{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(mine.bridge.Stop)
	theirs, err := start(ctx, coreSQLite.Open(t), network.Database.Open(t), &world{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(theirs.bridge.Stop)
	first, second, friend := mine.login, addLogin(t, mine, "second"), addLogin(t, theirs, "friend")
	for _, account := range []*bridgev2.UserLogin{first, second, friend} {
		for _, id := range []networkid.PortalID{family.ID, dm.ID} {
			said := makeMessage(networkid.PortalKey{ID: id, Receiver: account.ID}, networkid.MessageID(id), alice, 1,
				makeText("hi"))
			if res := account.QueueRemoteEvent(said); !res.Success {
				t.Fatalf("Alice's message in %s on %s was not handled: %v", id, account.ID, res.Error)
			}
		}
	}
	ids := []string{readCanonicalID(t, mine, first, family.ID), readCanonicalID(t, mine, second, family.ID),
		readCanonicalID(t, theirs, friend, family.ID)}
	if ids[0] != ids[1] || ids[0] != ids[2] {
		t.Errorf("the group's canonical id is the same from the user's second account %t and the friend's %t; want both",
			ids[0] == ids[1], ids[0] == ids[2])
	}
	if readCanonicalID(t, mine, first, dm.ID) == readCanonicalID(t, mine, second, dm.ID) {
		t.Error("the user's two accounts' DMs with Alice have one canonical id; want each account's own")
	}
}

// addLogin links another account of the user's, id, to b's bridge.
func addLogin(t *testing.T, b *bridged, id networkid.UserLoginID) *bridgev2.UserLogin {
	user, err := b.bridge.GetUserByMXID(t.Context(), UserID)
	if err != nil {
		t.Fatal(err)
	}
	account, err := user.NewLogin(t.Context(), &database.UserLogin{ID: id, RemoteName: string(id)}, nil)
	if err != nil {
		t.Fatal(err)
	}
	return account
}

// readCanonicalID reads the canonical id of account's chat of the conversation id as the server computes it: from the
// chat row's shared bit and the portal id bridgev2 holds for the chat's room, never from the key's receiver.
func readCanonicalID(t *testing.T, b *bridged, account *bridgev2.UserLogin, id networkid.PortalID) string {
	ctx := t.Context()
	var chat coredb.Chat
	if err := b.store.Read(ctx, func(q *coredb.Queries) error {
		var err error
		chat, err = q.LoadChat(ctx, canon.FormatChatKey(testNetwork, string(account.ID), string(id)))
		return err
	}); err != nil {
		t.Fatal(err)
	}
	portal, err := b.bridge.GetPortalByMXID(ctx, formatChatRoomID(chat.ID))
	if err != nil || portal == nil {
		t.Fatalf("bridgev2 holds portal %v for the chat's room: %v", portal, err)
	}
	return canon.FormatCanonicalID(testNetwork, string(account.ID), string(portal.ID), chat.Shared)
}

// Each case runs in a bubble, whose clock starts at 2000-01-01 UTC: a mute ends a day later.
func TestTheNetworksTagsPinArchiveAndMuteTheChat(t *testing.T) {
	t.Parallel()
	later := time.Date(2000, 1, 2, 0, 0, 0, 0, time.UTC)
	for name, tc := range map[string]struct {
		made     bridgev2.ChatInfo
		events   []bridgev2.RemoteEvent
		pinned   bool
		archived bool
		muted    int64
	}{
		"untagged":           {},
		"pinned":             {made: tagChatInfo(PinnedTag, time.Time{}), pinned: true},
		"archived":           {made: tagChatInfo(ArchiveTag, time.Time{}), archived: true},
		"muted until a time": {made: tagChatInfo("", later), muted: later.UnixMilli()},
		"pinned, then archived": {
			made: tagChatInfo(PinnedTag, time.Time{}), archived: true,
			events: []bridgev2.RemoteEvent{makeChatResync(dm, 2, tagChatInfo(ArchiveTag, time.Time{}))},
		},
		"archived, then pinned": {
			made: tagChatInfo(ArchiveTag, time.Time{}), pinned: true,
			events: []bridgev2.RemoteEvent{makeChatResync(dm, 2, tagChatInfo(PinnedTag, time.Time{}))},
		},
		"pinned, then unpinned": {
			made:   tagChatInfo(PinnedTag, time.Time{}),
			events: []bridgev2.RemoteEvent{makeChatResync(dm, 2, tagChatInfo("", time.Time{}))},
		},
		"muted, then unmuted": {
			made:   tagChatInfo("", later),
			events: []bridgev2.RemoteEvent{makeChatResync(dm, 2, tagChatInfo("", time.UnixMilli(0)))},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{info: tc.made})
				if err != nil {
					t.Fatal(err)
				}
				t.Cleanup(b.bridge.Stop)
				if err := b.send(append([]bridgev2.RemoteEvent{makeMessage(dm, "m1", alice, 1, makeText("hi"))},
					tc.events...)...); err != nil {
					t.Fatal(err)
				}
				got, err := b.readChatRows(t.Context(), dm)
				if err != nil {
					t.Fatal(err)
				}
				if got.chat.PinnedRank.Valid != tc.pinned || got.chat.Archived != tc.archived ||
					got.chat.MutedUntil != tc.muted {
					t.Errorf("pinned %t, archived %t, muted until %d; want %t, %t, %d", got.chat.PinnedRank.Valid,
						got.chat.Archived, got.chat.MutedUntil, tc.pinned, tc.archived, tc.muted)
				}
			})
		})
	}
}

// bridgev2's TagRoom takes no tag order, so the chats sit by when each got its pinned tag, newest first: the lower
// pinned rank sits higher. A chat pinned again keeps its place, and a new message moves no pin.
func TestPinnedChatsSitByWhenEachGotItsPinnedTagNewestFirstSinceBridgev2GivesNoTagOrder(t *testing.T) {
	t.Parallel()
	pinned := tagChatInfo(PinnedTag, time.Time{})
	b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{info: pinned})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi")), makeMessage(family, "m2", alice, 2, makeText("hi")),
		makeChatResync(dm, 3, pinned), makeMessage(dm, "m3", alice, 4, makeText("again"))); err != nil {
		t.Fatal(err)
	}
	first, err := b.readChatRows(t.Context(), family)
	if err != nil {
		t.Fatal(err)
	}
	second, err := b.readChatRows(t.Context(), dm)
	if err != nil {
		t.Fatal(err)
	}
	if !first.chat.PinnedRank.Valid || !second.chat.PinnedRank.Valid ||
		first.chat.PinnedRank.Int64 >= second.chat.PinnedRank.Int64 {
		t.Errorf("the group, pinned last, has rank %+v and the DM %+v; want both pinned, the group first",
			first.chat.PinnedRank, second.chat.PinnedRank)
	}
}

// A chat deleted on the network goes with its rows.
func TestAChatDeletedOnTheNetworkIsGone(t *testing.T) {
	t.Parallel()
	b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi")), &simplevent.ChatDelete{
		EventMeta: makeEventMeta(dm, bridgev2.RemoteEventChatDelete, me, 2)}); err != nil {
		t.Fatal(err)
	}
	if got, err := b.readChatRows(t.Context(), dm); !errors.Is(err, sql.ErrNoRows) {
		t.Errorf("rows %+v, %v; want none", got, err)
	}
}

func makeText(body string) *event.MessageEventContent {
	return &event.MessageEventContent{MsgType: event.MsgText, Body: body}
}

// makeMessage returns a message of one part that a sender sent to a chat at their nth time.
func makeMessage(key networkid.PortalKey, msg networkid.MessageID, sender bridgev2.EventSender, n int,
	content *event.MessageEventContent,
) *simplevent.PreConvertedMessage {
	return &simplevent.PreConvertedMessage{EventMeta: makeEventMeta(key, bridgev2.RemoteEventMessage, sender, n), ID: msg,
		Data: &bridgev2.ConvertedMessage{Parts: []*bridgev2.ConvertedMessagePart{{Type: event.EventMessage,
			Content: content}}}}
}

// convertAlbum returns a message's parts of text, one per body, as a Meta photo album sends one message in parts.
func convertAlbum(bodies ...string) *bridgev2.ConvertedMessage {
	parts := make([]*bridgev2.ConvertedMessagePart, len(bodies))
	for i, body := range bodies {
		parts[i] = &bridgev2.ConvertedMessagePart{ID: formatAlbumPartID(i), Type: event.EventMessage, Content: makeText(body)}
	}
	return &bridgev2.ConvertedMessage{Parts: parts}
}

// formatAlbumPartID returns the id of an album's ith part.
func formatAlbumPartID(i int) networkid.PartID { return networkid.PartID("p" + strconv.Itoa(i)) }

// makeAlbum returns a message of a part per body that a sender sent to a chat at their nth time.
func makeAlbum(key networkid.PortalKey, msg networkid.MessageID, sender bridgev2.EventSender, n int,
	bodies ...string,
) *simplevent.PreConvertedMessage {
	return &simplevent.PreConvertedMessage{EventMeta: makeEventMeta(key, bridgev2.RemoteEventMessage, sender, n), ID: msg,
		Data: convertAlbum(bodies...)}
}

// expectAlbumRows returns the rows of an album Alice sent the user at her nth time.
func expectAlbumRows(msg string, n int, bodies ...string) []coredb.Message {
	rows := make([]coredb.Message, len(bodies))
	for i, body := range bodies {
		rows[i] = changeRow(expectReceivedRow(msg, n, body), func(m *coredb.Message) {
			m.Part = string(formatAlbumPartID(i))
		})
	}
	return rows
}

func quoteMessage(target networkid.MessageID, msg *simplevent.PreConvertedMessage) *simplevent.PreConvertedMessage {
	msg.Data.ReplyTo = &networkid.MessageOptionalPartID{MessageID: target}
	return msg
}

// quotePart makes msg quote the part partID of another message.
func quotePart(target networkid.MessageID, partID networkid.PartID,
	msg *simplevent.PreConvertedMessage) *simplevent.PreConvertedMessage {
	msg.Data.ReplyTo = &networkid.MessageOptionalPartID{MessageID: target, PartID: &partID}
	return msg
}

// makeEdit returns a sender's edit of their message to a new text.
func makeEdit(key networkid.PortalKey, msg networkid.MessageID, sender bridgev2.EventSender, n int,
	body string,
) *simplevent.Message[string] {
	return makeEditWithExtra(key, msg, sender, n, body, nil)
}

// makeUnrenderedEdit returns what a network sends for a message it re-sent, such as one decrypted late: its new text,
// marked as an edit no one made.
func makeUnrenderedEdit(key networkid.PortalKey, msg networkid.MessageID, sender bridgev2.EventSender, n int,
	body string,
) *simplevent.Message[string] {
	return makeEditWithExtra(key, msg, sender, n, body, map[string]any{"com.beeper.dont_render_edited": true})
}

func makeEditWithExtra(key networkid.PortalKey, msg networkid.MessageID, sender bridgev2.EventSender, n int,
	body string, extra map[string]any,
) *simplevent.Message[string] {
	return &simplevent.Message[string]{EventMeta: makeEventMeta(key, bridgev2.RemoteEventEdit, sender, n), Data: body,
		TargetMessage: msg, ConvertEditFunc: func(_ context.Context, _ *bridgev2.Portal, _ bridgev2.MatrixAPI,
			existing []*database.Message, body string,
		) (*bridgev2.ConvertedEdit, error) {
			return &bridgev2.ConvertedEdit{ModifiedParts: []*bridgev2.ConvertedEditPart{{Part: existing[0],
				Type: event.EventMessage, Content: makeText(body), TopLevelExtra: extra}}}, nil
		}}
}

// makeRemoval returns a sender deleting their message for everyone.
func makeRemoval(key networkid.PortalKey, msg networkid.MessageID, sender bridgev2.EventSender,
	n int,
) *simplevent.MessageRemove {
	return &simplevent.MessageRemove{EventMeta: makeEventMeta(key, bridgev2.RemoteEventMessageRemove, sender, n),
		TargetMessage: msg}
}

// expectReceivedRow returns a part of a message Alice sent the user, at her nth time, as its row holds it on their
// device.
func expectReceivedRow(msg string, n int, body string) coredb.Message {
	return coredb.Message{SourceID: formatSourceID(msg), SortTs: deriveEventTime(n).UnixMilli(),
		Sender: string(alice.Sender), Text: body,
		Status: statusDelivered, Kind: corev1.RowKind_ROW_KIND_MESSAGE}
}

// expectReadRow returns expectReceivedRow's part once the user has read it, as a send of theirs after it reads it.
func expectReadRow(msg string, n int, body string) coredb.Message {
	return changeRow(expectReceivedRow(msg, n, body), func(m *coredb.Message) { m.Status = statusRead })
}

// changeRow returns a part's row as change leaves it.
func changeRow(part coredb.Message, change func(*coredb.Message)) coredb.Message {
	change(&part)
	return part
}

func markRead(part *coredb.Message) { part.Status = statusRead }

// expectOwnRow returns a part of a message the user sent, from any device, at their nth time, as its row holds it.
func expectOwnRow(msg string, n int, body string) coredb.Message {
	return coredb.Message{SourceID: formatSourceID(msg), SortTs: deriveEventTime(n).UnixMilli(),
		Sender: string(me.Sender), FromMe: true,
		Text: body, Status: statusSent, Kind: corev1.RowKind_ROW_KIND_MESSAGE}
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
		events: []bridgev2.RemoteEvent{makeMessage(dm, "m1", alice, 1, makeText("hi"))},
		want:   []coredb.Message{expectReceivedRow("m1", 1, "hi")},
		unread: 1,
	},
	"an album, one message in three parts, is one unread message": {
		events: []bridgev2.RemoteEvent{makeAlbum(dm, "m1", alice, 1, "a", "b", "c")},
		want:   expectAlbumRows("m1", 1, "a", "b", "c"),
		unread: 1,
	},
	"a read leaves the albums after it one unread message each": {
		events: []bridgev2.RemoteEvent{makeAlbum(dm, "m1", alice, 1, "a", "b"), makeAlbum(dm, "m2", alice, 2, "c", "d"),
			makeReadReceipt("m1", me, 3)},
		want: append([]coredb.Message{changeRow(expectReceivedRow("m1", 1, "a"), func(m *coredb.Message) {
			markRead(m)
			m.Part = string(formatAlbumPartID(0))
		}), changeRow(expectReceivedRow("m1", 1, "b"), func(m *coredb.Message) {
			markRead(m)
			m.Part = string(formatAlbumPartID(1))
		})}, expectAlbumRows("m2", 2, "c", "d")...),
		unread: 1,
	},
	"the user's message from another device is theirs and sent": {
		events: []bridgev2.RemoteEvent{makeMessage(dm, "m1", me, 1, makeText("hi"))},
		want:   []coredb.Message{expectOwnRow("m1", 1, "hi")},
	},
	"a reply names the message it quotes, and the user's reply reads the chat": {
		events: []bridgev2.RemoteEvent{makeMessage(dm, "m1", alice, 1, makeText("hi")),
			quoteMessage("m1", makeMessage(dm, "m2", me, 2, makeText("hello")))},
		want: []coredb.Message{changeRow(expectReceivedRow("m1", 1, "hi"), markRead),
			changeRow(expectOwnRow("m2", 2, "hello"), func(m *coredb.Message) { m.ReplyTo = "m1" })},
	},
	"a reply that names a part of the message it quotes keeps the part": {
		events: []bridgev2.RemoteEvent{makeAlbum(dm, "m1", alice, 1, "a", "b"),
			quotePart("m1", formatAlbumPartID(1), makeMessage(dm, "m2", me, 2, makeText("hello")))},
		want: []coredb.Message{changeRow(expectReceivedRow("m1", 1, "a"), func(m *coredb.Message) {
			markRead(m)
			m.Part = string(formatAlbumPartID(0))
		}), changeRow(expectReceivedRow("m1", 1, "b"), func(m *coredb.Message) {
			markRead(m)
			m.Part = string(formatAlbumPartID(1))
		}), changeRow(expectOwnRow("m2", 2, "hello"), func(m *coredb.Message) {
			m.ReplyTo, m.ReplyToPart = "m1", sql.NullString{String: string(formatAlbumPartID(1)), Valid: true}
		})},
	},
	"formatted text keeps only the markup the timeline draws": {
		events: []bridgev2.RemoteEvent{makeMessage(dm, "m1", alice, 1, &event.MessageEventContent{MsgType: event.MsgText,
			Body: "bold", Format: event.FormatHTML, FormattedBody: `<b onclick="x()">bold</b><script>x()</script>`})},
		want: []coredb.Message{changeRow(expectReceivedRow("m1", 1, "bold"), func(m *coredb.Message) {
			m.Markup = markup.Sanitize("<b>bold</b>")
		})},
		unread: 1,
	},
	"an edit replaces the part's text": {
		events: []bridgev2.RemoteEvent{makeMessage(dm, "m1", alice, 1, makeText("hi")),
			makeEdit(dm, "m1", alice, 2, "hello")},
		want: []coredb.Message{changeRow(expectReceivedRow("m1", 1, "hello"),
			func(m *coredb.Message) { m.EditedTs = deriveEventTime(2).UnixMilli() })},
		unread: 1,
	},
	"an edit a network marks as unrendered changes the text and shows no edit": {
		events: []bridgev2.RemoteEvent{makeMessage(dm, "m1", alice, 1, makeText("hi")),
			makeUnrenderedEdit(dm, "m1", alice, 2, "hello")},
		want:   []coredb.Message{expectReceivedRow("m1", 1, "hello")},
		unread: 1,
	},
	"an unrendered edit leaves the time of an earlier edit": {
		events: []bridgev2.RemoteEvent{makeMessage(dm, "m1", alice, 1, makeText("hi")),
			makeEdit(dm, "m1", alice, 2, "hello"), makeUnrenderedEdit(dm, "m1", alice, 3, "hello again")},
		want: []coredb.Message{changeRow(expectReceivedRow("m1", 1, "hello again"),
			func(m *coredb.Message) { m.EditedTs = deriveEventTime(2).UnixMilli() })},
		unread: 1,
	},
	"a delete for everyone keeps the part without its content": {
		events: []bridgev2.RemoteEvent{makeMessage(dm, "m1", alice, 1, makeText("hi")), makeRemoval(dm, "m1", alice, 2)},
		want:   []coredb.Message{changeRow(expectReceivedRow("m1", 1, ""), func(m *coredb.Message) { m.Deleted = true })},
		unread: 1,
	},
}

func TestNetworkMessagesBecomePartsOfTheirChat(t *testing.T) {
	t.Parallel()
	for name, tc := range partCases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.send(tc.events...); err != nil {
				t.Fatal(err)
			}
			got, err := b.readChatRows(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(got.parts, tc.want) || got.chat.Unread != tc.unread {
				t.Errorf("parts %+v, %d unread; want %+v, %d unread", got.parts, got.chat.Unread, tc.want, tc.unread)
			}
		})
	}
}

// makeCallStart returns a call's part as mautrix-whatsapp's convertCallStart builds it: a text from the caller in
// upstream's English, marked as a call of callType, which upstream gives as "" for a call one to one and "group" for a
// group's, and never as a medium.
func makeCallStart(callType string) *event.MessageEventContent {
	body := "Incoming call. Use the WhatsApp app to answer."
	if callType != "" {
		body = "Incoming " + callType + " call. Use the WhatsApp app to answer."
	}
	return &event.MessageEventContent{MsgType: event.MsgText, Body: body,
		BeeperActionMessage: &event.BeeperActionMessage{Type: event.BeeperActionMessageCall,
			CallType: event.BeeperActionMessageCallType(callType)}}
}

// makeCallLog returns a call's part as mautrix-meta's xmaCallLogToMatrix builds it, which names the medium:
// "Audio call" or "Video call", marked as a call of callType, "voice" or "video".
func makeCallLog(callType event.BeeperActionMessageCallType) *event.MessageEventContent {
	body := "Audio call"
	if callType == event.BeeperActionMessageCallTypeVideo {
		body = "Video call"
	}
	return &event.MessageEventContent{MsgType: event.MsgText, Body: body,
		BeeperActionMessage: &event.BeeperActionMessage{Type: event.BeeperActionMessageCall, CallType: callType}}
}

// makeNotice returns a part a network could only pass on as a notice, in its own words.
func makeNotice(body string) *event.MessageEventContent {
	return &event.MessageEventContent{MsgType: event.MsgNotice, Body: body}
}

// kindCases are the kinds of row a network's parts make: each case sends to the direct chat, which then holds rows of
// the kinds want, each from Alice, with unread messages unread and its newest row previewed as preview.
var kindCases = map[string]struct {
	send    func(b *bridged) error
	want    []corev1.RowKind
	unread  int64
	preview *corev1.MessageSummary
}{
	"a network's notice is a notice from its sender that counts": {
		send: func(b *bridged) error {
			return b.send(makeMessage(dm, "m1", alice, 1, makeNotice("Unsupported message")))
		},
		want: []corev1.RowKind{corev1.RowKind_ROW_KIND_NOTICE}, unread: 1,
		preview: &corev1.MessageSummary{Text: "Unsupported message", Kind: corev1.RowKind_ROW_KIND_NOTICE},
	},
	"a notice upstream marks with an action other than a call is still a notice": {
		send: func(b *bridged) error {
			notice := makeNotice("Some messages are missing")
			notice.BeeperActionMessage = &event.BeeperActionMessage{Type: "message_history_notice"}
			return b.send(makeMessage(dm, "m1", alice, 1, notice))
		},
		want: []corev1.RowKind{corev1.RowKind_ROW_KIND_NOTICE}, unread: 1,
		preview: &corev1.MessageSummary{Text: "Some messages are missing", Kind: corev1.RowKind_ROW_KIND_NOTICE},
	},
	"a notice the network rewrites with the message it stood for becomes that message": {
		send: func(b *bridged) error {
			return b.send(makeMessage(dm, "m1", alice, 1, makeNotice("Failed to bridge media")),
				makeUnrenderedEdit(dm, "m1", alice, 2, "hello"))
		},
		want: []corev1.RowKind{corev1.RowKind_ROW_KIND_MESSAGE}, unread: 1,
		preview: &corev1.MessageSummary{Text: "hello", Kind: corev1.RowKind_ROW_KIND_MESSAGE},
	},
	"a call is one call from its caller that counts once, of a medium WhatsApp does not name": {
		send: func(b *bridged) error { return b.send(makeMessage(dm, "call-1", alice, 1, makeCallStart(""))) },
		want: []corev1.RowKind{corev1.RowKind_ROW_KIND_CALL}, unread: 1,
		preview: &corev1.MessageSummary{Text: makeCallStart("").Body, Kind: corev1.RowKind_ROW_KIND_CALL,
			Call: &corev1.CallStart{Medium: corev1.CallMedium_CALL_MEDIUM_UNKNOWN}},
	},
	"a group call names no medium either": {
		send: func(b *bridged) error {
			return b.send(makeMessage(dm, "call-1", alice, 1, makeCallStart("group")))
		},
		want: []corev1.RowKind{corev1.RowKind_ROW_KIND_CALL}, unread: 1,
		preview: &corev1.MessageSummary{Text: makeCallStart("group").Body, Kind: corev1.RowKind_ROW_KIND_CALL,
			Call: &corev1.CallStart{Medium: corev1.CallMedium_CALL_MEDIUM_UNKNOWN}},
	},
	"a call the network names as video is a video call": {
		send: func(b *bridged) error { return b.send(makeMessage(dm, "call-1", alice, 1, makeCallLog("video"))) },
		want: []corev1.RowKind{corev1.RowKind_ROW_KIND_CALL}, unread: 1,
		preview: &corev1.MessageSummary{Text: makeCallLog("video").Body, Kind: corev1.RowKind_ROW_KIND_CALL,
			Call: &corev1.CallStart{Medium: corev1.CallMedium_CALL_MEDIUM_VIDEO}},
	},
	"a call the network names as voice is a voice call": {
		send: func(b *bridged) error { return b.send(makeMessage(dm, "call-1", alice, 1, makeCallLog("voice"))) },
		want: []corev1.RowKind{corev1.RowKind_ROW_KIND_CALL}, unread: 1,
		preview: &corev1.MessageSummary{Text: makeCallLog("voice").Body, Kind: corev1.RowKind_ROW_KIND_CALL,
			Call: &corev1.CallStart{Medium: corev1.CallMedium_CALL_MEDIUM_VOICE}},
	},
	"a notice of bridgev2's own, which carries no message, writes nothing": {
		send: func(b *bridged) error {
			if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
				return err
			}
			got, err := b.readChatRows(context.Background(), dm)
			if err != nil {
				return err
			}
			_, err = b.bridge.Bot.SendMessage(context.Background(), formatChatRoomID(got.chat.ID), event.EventMessage,
				&event.Content{Parsed: makeNotice("Disappearing messages set to 1 day")}, nil)
			return err
		},
		want: []corev1.RowKind{corev1.RowKind_ROW_KIND_MESSAGE}, unread: 1,
		preview: &corev1.MessageSummary{Text: "hi", Kind: corev1.RowKind_ROW_KIND_MESSAGE},
	},
}

func TestANetworksPartKeepsItsKind(t *testing.T) {
	t.Parallel()
	for name, tc := range kindCases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := tc.send(b); err != nil {
				t.Fatal(err)
			}
			got, err := b.readChatRows(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			var kinds []corev1.RowKind
			for _, part := range got.parts {
				kinds = append(kinds, part.Kind)
				if part.Sender != string(alice.Sender) || part.FromMe {
					t.Errorf("a %v row from %q (from the user: %t); want Alice's", part.Kind, part.Sender, part.FromMe)
				}
			}
			if !slices.Equal(kinds, tc.want) || got.chat.Unread != tc.unread {
				t.Errorf("rows of kinds %v, %d unread; want %v, %d unread", kinds, got.chat.Unread, tc.want, tc.unread)
			}
			preview, err := readPreview(t.Context(), b.store)
			if err != nil {
				t.Fatal(err)
			}
			want := proto.CloneOf(tc.preview)
			want.MediaKind = corev1.MediaKind_MEDIA_KIND_NONE
			if !proto.Equal(preview, want) {
				t.Errorf("the preview is of kind %v, call %v; want %v, %v, and its text as the row holds it",
					preview.Kind, preview.Call, want.Kind, want.Call)
			}
		})
	}
}

// A part bridgev2 sends to a chat whose row is gone fails, rather than vanishing as a part the chat already holds.
func TestAPartForAChatWhoseRowIsGoneFails(t *testing.T) {
	t.Parallel()
	b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
		t.Fatal(err)
	}
	got, err := b.readChatRows(t.Context(), dm)
	if err != nil {
		t.Fatal(err)
	}
	if err := b.store.Write(t.Context(), func(q *coredb.Queries) error {
		return q.DeleteChat(t.Context(), got.chat.ID)
	}); err != nil {
		t.Fatal(err)
	}
	if err := b.send(makeMessage(dm, "m2", alice, 2, makeText("again"))); err == nil {
		t.Error("a part for a chat whose row is gone was taken as one the chat holds")
	}
}

// A media part keeps its caption as its text, and names the network's media, which the network fetches on demand.
func TestAMediaPartKeepsItsCaptionAndNamesTheNetworksMedia(t *testing.T) {
	t.Parallel()
	b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	media := networkid.MediaID("photo-1")
	uri, err := b.bridge.Matrix.GenerateContentURI(t.Context(), media)
	if err != nil {
		t.Fatal(err)
	}
	if err := b.send(makeMessage(dm, "m1", alice, 1, &event.MessageEventContent{MsgType: event.MsgImage, Body: "look",
		FileName: "photo.jpg", URL: uri, Info: &event.FileInfo{MimeType: "image/jpeg", Width: 4, Height: 3}})); err != nil {
		t.Fatal(err)
	}
	got, err := b.readChatRows(t.Context(), dm)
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

// makeReaction returns a sender's reaction to a message. A network whose senders react once to a message gives no emoji
// id.
func makeReaction(msg networkid.MessageID, sender bridgev2.EventSender, n int, emojiID networkid.EmojiID,
	emoji string,
) *simplevent.Reaction {
	return &simplevent.Reaction{EventMeta: makeEventMeta(dm, bridgev2.RemoteEventReaction, sender, n), TargetMessage: msg,
		EmojiID: emojiID, Emoji: emoji}
}

// makeUnreaction returns a sender taking their reaction to a message back.
func makeUnreaction(msg networkid.MessageID, sender bridgev2.EventSender, n int,
	emojiID networkid.EmojiID,
) *simplevent.Reaction {
	return &simplevent.Reaction{EventMeta: makeEventMeta(dm, bridgev2.RemoteEventReactionRemove, sender, n),
		TargetMessage: msg,
		EmojiID:       emojiID}
}

// expectReactionRow returns the row of a sender's reaction to m1 at their nth time, the user's when the sender is.
func expectReactionRow(sender bridgev2.EventSender, n int, emojiID networkid.EmojiID, emoji string) coredb.Reaction {
	return coredb.Reaction{SourceID: "m1", Sender: string(sender.Sender), EmojiID: string(emojiID), Emoji: emoji,
		Ts: deriveEventTime(n).UnixMilli(), FromMe: sender.IsFromMe}
}

func TestReactionsBecomeRowsOfTheirChat(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		events []bridgev2.RemoteEvent
		want   []coredb.Reaction
	}{
		"a contact's reaction": {
			events: []bridgev2.RemoteEvent{makeReaction("m1", alice, 2, "", "👍")},
			want:   []coredb.Reaction{expectReactionRow(alice, 2, "", "👍")},
		},
		"the user's reaction from another device": {
			events: []bridgev2.RemoteEvent{makeReaction("m1", me, 2, "", "😂")},
			want:   []coredb.Reaction{expectReactionRow(me, 2, "", "😂")},
		},
		"a sender's new reaction replaces theirs": {
			events: []bridgev2.RemoteEvent{makeReaction("m1", alice, 2, "", "👍"), makeReaction("m1", alice, 3, "", "😂")},
			want:   []coredb.Reaction{expectReactionRow(alice, 3, "", "😂")},
		},
		"a reaction taken back": {
			events: []bridgev2.RemoteEvent{makeReaction("m1", alice, 2, "", "👍"), makeUnreaction("m1", alice, 3, "")},
		},
		// Where a sender may react more than once, bridgev2 keeps no emoji of the network's: the row's is the
		// reaction's key, to which bridgev2 adds the emoji variation selector.
		"on a network where a sender reacts more than once, the reaction taken back alone goes": {
			events: []bridgev2.RemoteEvent{makeReaction("m1", alice, 2, "👍", "👍"),
				makeReaction("m1", alice, 3, "😂", "😂"),
				makeUnreaction("m1", alice, 4, "👍")},
			want: []coredb.Reaction{expectReactionRow(alice, 3, "😂", "😂")},
		},
		"on a network where a sender reacts more than once, each reaction is kept": {
			events: []bridgev2.RemoteEvent{makeReaction("m1", alice, 2, "👍", "👍"),
				makeReaction("m1", alice, 3, "😂", "😂")},
			want: []coredb.Reaction{expectReactionRow(alice, 2, "👍", "👍️"),
				expectReactionRow(alice, 3, "😂", "😂")},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
				t.Fatal(err)
			}
			if err := b.send(tc.events...); err != nil {
				t.Fatal(err)
			}
			got, err := b.readChatRows(t.Context(), dm)
			if err != nil || !reflect.DeepEqual(got.reactions, tc.want) {
				t.Errorf("reactions %+v, %v; want %+v", got.reactions, err, tc.want)
			}
		})
	}
}

func TestWhatMayNotifyIsMarkedDueAsItArrivesAndAReadClearsIt(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		events []bridgev2.RemoteEvent
		want   []string
	}{
		"a message received live": {
			events: []bridgev2.RemoteEvent{makeMessage(dm, "m1", alice, 1, makeText("hi"))},
			want:   []string{"m1"},
		},
		"the user's own message, from another device": {
			events: []bridgev2.RemoteEvent{makeMessage(dm, "m1", me, 1, makeText("hi"))},
		},
		"a network's notice": {
			events: []bridgev2.RemoteEvent{makeMessage(dm, "m1", alice, 1, makeNotice("Unsupported message"))},
		},
		"a call": {
			events: []bridgev2.RemoteEvent{makeMessage(dm, "call-1", alice, 1, makeCallStart(""))},
		},
		"an album, once by its first part": {
			events: []bridgev2.RemoteEvent{makeAlbum(dm, "m1", alice, 1, "a", "b")},
			want:   []string{"m1p0"},
		},
		"a contact's reaction to the user's message": {
			events: []bridgev2.RemoteEvent{makeMessage(dm, "m1", me, 1, makeText("hi")),
				makeReaction("m1", alice, 2, "", "👍")},
			want: []string{"reaction to m1"},
		},
		"a contact's reaction to their own message": {
			events: []bridgev2.RemoteEvent{makeMessage(dm, "m1", alice, 1, makeText("hi")),
				makeReaction("m1", alice, 2, "", "👍")},
			want: []string{"m1"},
		},
		"the user's reaction to their own message, from another device": {
			events: []bridgev2.RemoteEvent{makeMessage(dm, "m1", me, 1, makeText("hi")),
				makeReaction("m1", me, 2, "", "👍")},
		},
		"a contact's new reaction in place of theirs, once": {
			events: []bridgev2.RemoteEvent{makeMessage(dm, "m1", me, 1, makeText("hi")),
				makeReaction("m1", alice, 2, "", "👍"), makeReaction("m1", alice, 3, "", "😂")},
			want: []string{"reaction to m1"},
		},
		"a reaction taken back": {
			events: []bridgev2.RemoteEvent{makeMessage(dm, "m1", me, 1, makeText("hi")),
				makeReaction("m1", alice, 2, "", "👍"), makeUnreaction("m1", alice, 3, "")},
		},
		"a read on another device up to the newest": {
			events: []bridgev2.RemoteEvent{makeMessage(dm, "m1", alice, 1, makeText("a")),
				makeMessage(dm, "m2", alice, 2, makeText("b")), makeReadReceipt("m2", me, 3)},
		},
		"a read up to an older message leaves the newer": {
			events: []bridgev2.RemoteEvent{makeMessage(dm, "m1", alice, 1, makeText("a")),
				makeMessage(dm, "m2", alice, 2, makeText("b")), makeReadReceipt("m1", me, 3)},
			want: []string{"m2"},
		},
		"a read up to the newest takes a reaction to an older message": {
			events: []bridgev2.RemoteEvent{makeMessage(dm, "m1", me, 1, makeText("a")),
				makeMessage(dm, "m2", alice, 2, makeText("b")), makeReaction("m1", alice, 3, "", "👍"),
				makeReadReceipt("m2", me, 4)},
		},
		"a contact's read is no read of the user's": {
			events: []bridgev2.RemoteEvent{makeMessage(dm, "m1", me, 1, makeText("a")),
				makeMessage(dm, "m2", alice, 2, makeText("b")), makeReadReceipt("m1", alice, 3)},
			want: []string{"m2"},
		},
		"the user's message reads the chat up to it": {
			events: []bridgev2.RemoteEvent{makeMessage(dm, "m1", alice, 1, makeText("a")),
				makeMessage(dm, "m2", me, 2, makeText("b"))},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.send(tc.events...); err != nil {
				t.Fatal(err)
			}
			got, err := b.claimDue(t.Context())
			if err != nil || !reflect.DeepEqual(got, tc.want) {
				t.Errorf("due %q, %v; want %q", got, err, tc.want)
			}
		})
	}
}

// A contact's new reaction in place of theirs notifies again after a pass took the old one, as WhatsApp notifies each.
// A row a pass holds is not taken again before its claim is old.
func TestAReplacedReactionIsDueAgainAfterAPassClaimedIt(t *testing.T) {
	t.Parallel()
	b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	if err := b.send(makeMessage(dm, "m1", me, 1, makeText("hi")), makeReaction("m1", alice, 2, "", "👍")); err != nil {
		t.Fatal(err)
	}
	for i, want := range [][]string{{"reaction to m1"}, nil} {
		if got, err := b.claimDue(t.Context()); err != nil || !reflect.DeepEqual(got, want) {
			t.Fatalf("claim %d: due %q, %v; want %q", i, got, err, want)
		}
	}
	if err := b.send(makeReaction("m1", alice, 3, "", "😂")); err != nil {
		t.Fatal(err)
	}
	if got, err := b.claimDue(t.Context()); err != nil || !reflect.DeepEqual(got, []string{"reaction to m1"}) {
		t.Errorf("after the new reaction, due %q, %v; want it once", got, err)
	}
}

func (b *bridged) readPerson(ctx context.Context, user networkid.UserID) (coredb.Person, error) {
	var p coredb.Person
	err := b.store.Read(ctx, func(q *coredb.Queries) error {
		var err error
		p, err = q.ReadPerson(ctx, coredb.ReadPersonParams{Network: testNetwork, ID: string(user)})
		return err
	})
	return p, err
}

// expectAliceRow returns Alice's person row with a name, a number and an avatar.
func expectAliceRow(name, pn, avatar string) coredb.Person {
	var uri string
	if avatar != "" {
		uri = string(formatContentURI(networkid.MediaID(avatar)))
	}
	return coredb.Person{Network: testNetwork, ID: string(alice.Sender), Name: name, Pn: pn, Avatar: uri,
		DisplayName: cmp.Or(name, pn)}
}

// A ghost's profile, as bridgev2 takes it from the network's connector when the ghost first sends and as the connector
// changes it later, is the person's row: their one name, their number from a tel: identifier, and their avatar.
func TestAPersonsRowIsTheirGhostsProfile(t *testing.T) {
	t.Parallel()
	profile := bridgev2.UserInfo{Name: new("Alice"), Identifiers: []string{"tel:+60111111111", "alice@example"},
		Avatar: &bridgev2.Avatar{ID: "a1", MXC: formatContentURI(networkid.MediaID("a1"))}}
	for name, tc := range map[string]struct {
		profile bridgev2.UserInfo
		then    func(context.Context, *bridgev2.Ghost)
		want    coredb.Person
	}{
		"the profile the network gives": {profile: profile, want: expectAliceRow("Alice", "+60111111111", "a1")},
		"a person with no name is called by their number": {
			profile: bridgev2.UserInfo{Identifiers: []string{"tel:+60111111111"}},
			want:    expectAliceRow("", "+60111111111", ""),
		},
		"the network renames them": {
			profile: profile,
			then:    func(ctx context.Context, g *bridgev2.Ghost) { g.UpdateName(ctx, "Alice B") },
			want:    expectAliceRow("Alice B", "+60111111111", "a1"),
		},
		"their avatar goes": {
			profile: profile,
			then: func(ctx context.Context, g *bridgev2.Ghost) {
				g.UpdateAvatar(ctx, &bridgev2.Avatar{ID: "", Remove: true})
			},
			want: expectAliceRow("Alice", "+60111111111", ""),
		},
		"their number changes": {
			profile: profile,
			then: func(ctx context.Context, g *bridgev2.Ghost) {
				g.UpdateContactInfo(ctx, []string{"tel:+60222222222"}, nil, nil)
			},
			want: expectAliceRow("Alice", "+60222222222", "a1"),
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t),
				&world{people: map[networkid.UserID]bridgev2.UserInfo{alice.Sender: tc.profile}})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
				t.Fatal(err)
			}
			if tc.then != nil {
				ghost, err := b.bridge.GetGhostByID(t.Context(), alice.Sender)
				if err != nil {
					t.Fatal(err)
				}
				tc.then(t.Context(), ghost)
			}
			got, err := b.readPerson(t.Context(), alice.Sender)
			if err != nil || !reflect.DeepEqual(got, tc.want) {
				t.Errorf("Alice's row is %+v (%v); want %+v", got, err, tc.want)
			}
		})
	}
}

func TestDeletingAChatErasesItsContentWithTheStoreOpen(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "core.sqlite")
	s, err := store.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := s.Close(); err != nil {
			t.Error(err)
		}
	})
	b, err := start(ctx, s, network.Database.Open(t), &world{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	if err := b.send(makeMessage(dm, "m1", alice, 1, makeText(sink.Sentinel))); err != nil {
		t.Fatal("the bridge could not write the first message")
	}
	// Copy the first message into core.sqlite while the store stays open, then put another in the WAL.
	if err := s.Erase(ctx, func(*coredb.Queries) error { return nil }); err != nil {
		t.Fatal(err)
	}
	if err := b.send(makeMessage(dm, "m2", alice, 2, makeText(sink.Sentinel))); err != nil {
		t.Fatal("the bridge could not write the second message")
	}
	files := []string{path, path + "-wal"}
	for _, file := range files {
		if _, held, err := sink.FindSentinelInFile(file); err != nil || !held {
			t.Fatalf("%s holds none of the marker before deletion (%v)", filepath.Base(file), err)
		}
	}
	before, err := b.readChatRows(ctx, dm)
	if err != nil {
		t.Fatal(err)
	}
	if err := b.matrix.BotIntent().DeleteRoom(ctx, formatChatRoomID(before.chat.ID), false); err != nil {
		t.Fatal(err)
	}
	for _, file := range files {
		if form, held, err := sink.FindSentinelInFile(file); err != nil || held {
			t.Errorf("%s after deletion holds marker: %t (%s), error: %v", filepath.Base(file), held, form, err)
		}
	}
	if _, err := b.readChatRows(ctx, dm); !errors.Is(err, sql.ErrNoRows) {
		t.Errorf("reading the deleted chat returned %v", err)
	}
	if due, err := b.claimDue(ctx); err != nil || due != nil {
		t.Errorf("the deleted chat leaves due %q, %v", due, err)
	}
}

// A message deleted on the network, for everyone or with its chat, leaves no copy of its text in core.sqlite or its
// WAL once bridgev2 has handled the delete, with the file open throughout, as the core keeps it: neither its own nor
// the copy a reply to it carried. The text is longer than a page, and the WAL holds it first, so the scan is seen to
// find it.
func TestADeletedMessagesTextLeavesCoreSQLiteAndItsWAL(t *testing.T) {
	t.Parallel()
	long := strings.Repeat(sink.Sentinel+" ", 200)
	// The user's reply m2 carries its copy of m1, which arrives after it with other text.
	reply := quoteMessage("m1", makeMessage(dm, "m2", me, 2, makeText("hello")))
	reply.Data.ReplyToUser, reply.Data.ReplyToQuote = alice.Sender, makeText(long)
	hidden := makeRemoval(dm, "m1", me, 3)
	hidden.OnlyForMe, hidden.HidePlaceholder = true, true
	for name, tc := range map[string]struct {
		arrive     []bridgev2.RemoteEvent
		deleted    bridgev2.RemoteEvent
		wantNoPart bool
	}{
		"deleted for everyone": {arrive: []bridgev2.RemoteEvent{makeMessage(dm, "m1", alice, 1, makeText(long))},
			deleted: makeRemoval(dm, "m1", alice, 2)},
		"deleted for me": {arrive: []bridgev2.RemoteEvent{makeMessage(dm, "m1", alice, 1, makeText(long))},
			deleted: hidden, wantNoPart: true},
		"its chat deleted": {arrive: []bridgev2.RemoteEvent{makeMessage(dm, "m1", alice, 1, makeText(long))},
			deleted: &simplevent.ChatDelete{EventMeta: makeEventMeta(dm, bridgev2.RemoteEventChatDelete, me, 2)}},
		"a reply's copy of it, deleted for everyone": {
			arrive:  []bridgev2.RemoteEvent{reply, makeMessage(dm, "m1", alice, 1, makeText("hi"))},
			deleted: makeRemoval(dm, "m1", alice, 3)},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			path := filepath.Join(t.TempDir(), "core.sqlite")
			s, err := store.Open(t.Context(), path)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if err := s.Close(); err != nil {
					t.Error(err)
				}
			})
			b, err := start(t.Context(), s, network.Database.Open(t), &world{})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.send(tc.arrive...); err != nil {
				t.Fatal(err)
			}
			if _, held, err := sink.FindSentinelInFile(path + "-wal"); err != nil || !held {
				t.Fatalf("the WAL holds none of the message to begin with (%v)", err)
			}
			if err := b.send(tc.deleted); err != nil {
				t.Fatal(err)
			}
			for _, p := range []string{path, path + "-wal"} {
				if form, held, err := sink.FindSentinelInFile(p); err != nil || held {
					t.Errorf("once the delete is handled, %s holds the text (%s), %v", filepath.Base(p), form, err)
				}
			}
			if tc.wantNoPart {
				got, err := b.readChatRows(t.Context(), dm)
				if err != nil || len(got.parts) != 0 {
					t.Errorf("message count %d (%v); want no part after erasure", len(got.parts), err)
				}
			}
		})
	}
}

func TestAMessageRedactionLeavesWhatItsContentCallsFor(t *testing.T) {
	t.Parallel()
	limit := event.BeeperViewLimitedMedia{Type: "count", Count: 1}
	for name, tc := range map[string]struct {
		hidePlaceholder bool
		raw             map[string]any
		kept            bool
		deleted         bool
	}{
		"deleted for everyone leaves a tombstone":  {kept: true, deleted: true},
		"a hidden placeholder leaves no row":       {hidePlaceholder: true},
		"an opened view-once part keeps its limit": {kept: true, raw: map[string]any{"com.beeper.view_limited": true}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			ctx := t.Context()
			b, err := start(ctx, coreSQLite.Open(t), network.Database.Open(t), &world{})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.sendPart(ctx, event.EventMessage, func(uri id.ContentURIString) *event.MessageEventContent {
				return &event.MessageEventContent{MsgType: event.MsgImage, URL: uri, BeeperViewLimited: &limit,
					Body: sink.Sentinel, FileName: "photo.jpg", Format: event.FormatHTML,
					FormattedBody: "<b>" + sink.Sentinel + "</b>",
					Info:          &event.FileInfo{ThumbnailURL: uri, Blurhash: sink.Sentinel, Width: 12}}
			}, nil); err != nil {
				t.Fatal(err)
			}
			reply := quoteMessage("m1", makeMessage(dm, "m2", me, 2, makeText("hello")))
			reply.Data.ReplyToUser, reply.Data.ReplyToQuote = alice.Sender, makeText(sink.Sentinel)
			if err := b.send(reply, makeReaction("m1", alice, 3, "", "👍"), makeReaction("m1", me, 4, "", "😂"),
				makeReaction("m2", alice, 5, "", "👍")); err != nil {
				t.Fatal(err)
			}
			before, err := b.readChatRows(ctx, dm)
			if err != nil || len(before.reactions) != 3 || len(before.parts) != 2 || before.parts[1].QuoteText == "" {
				t.Fatalf("want two parts, the reply's copy, and three reactions before redaction (%v)", err)
			}
			if before.parts[0].Text != sink.Sentinel || before.parts[0].Markup.String() == "" ||
				!strings.Contains(before.parts[0].MediaJson, sink.Sentinel) {
				t.Fatal("want the original photo caption, markup, and blurhash before redaction")
			}
			content := &event.Content{Parsed: &event.RedactionEventContent{
				Redacts: formatPartEventID(before.chat.ID, "m1", ""), DontRenderPlaceholder: tc.hidePlaceholder,
			}, Raw: tc.raw}
			if _, err := b.bridge.Bot.SendMessage(ctx, formatChatRoomID(before.chat.ID), event.EventRedaction,
				content, nil); err != nil {
				t.Fatal(err)
			}
			got, err := b.readChatRows(ctx, dm)
			if err != nil {
				t.Fatal(err)
			}
			if len(got.reactions) != 1 || got.reactions[0].SourceID != "m2" {
				t.Error("want only the reaction to the reply")
			}
			if i := slices.IndexFunc(got.parts, func(m coredb.Message) bool { return m.SourceID == formatSourceID("m2") }); i < 0 || got.parts[i].QuoteText != "" || got.parts[i].QuoteSender != "" {
				t.Error("want the reply without its copy")
			}
			i := slices.IndexFunc(got.parts, func(m coredb.Message) bool { return m.SourceID == formatSourceID("m1") })
			if (i >= 0) != tc.kept {
				t.Fatalf("part kept = %v, want %v", i >= 0, tc.kept)
			}
			if i < 0 {
				return
			}
			part := got.parts[i]
			if part.Deleted != tc.deleted {
				t.Errorf("tombstone = %v, want %v", part.Deleted, tc.deleted)
			}
			if tc.deleted {
				if part.MediaJson != "" {
					t.Error("want the tombstone without media")
				}
				return
			}
			var media event.MessageEventContent
			if err := json.Unmarshal([]byte(part.MediaJson), &media); err != nil {
				t.Fatal("want retained view-once media metadata")
			}
			if !reflect.DeepEqual(media, event.MessageEventContent{MsgType: event.MsgImage, BeeperViewLimited: &limit}) {
				t.Error("want only the photo kind and view limit after opening")
			}
			if part.Text != "" || part.Markup.String() != "" {
				t.Error("want no caption or markup after opening")
			}
		})
	}
	t.Run("an edit that drops one part keeps the message's reactions", func(t *testing.T) {
		t.Parallel()
		ctx := t.Context()
		b, err := start(ctx, coreSQLite.Open(t), network.Database.Open(t), &world{})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(b.bridge.Stop)
		edit := makeEdit(dm, "m1", alice, 3, "")
		edit.ConvertEditFunc = func(_ context.Context, _ *bridgev2.Portal, _ bridgev2.MatrixAPI,
			existing []*database.Message, _ string,
		) (*bridgev2.ConvertedEdit, error) {
			return &bridgev2.ConvertedEdit{DeletedParts: existing[1:]}, nil
		}
		if err := b.send(makeAlbum(dm, "m1", alice, 1, "first", "second"),
			makeReaction("m1", alice, 2, "", "👍"), edit); err != nil {
			t.Fatal(err)
		}
		got, err := b.readChatRows(ctx, dm)
		if err != nil || len(got.parts) != 2 || got.parts[0].Deleted || !got.parts[1].Deleted {
			t.Fatalf("want the edit to redact only the second part (%v)", err)
		}
		if !reflect.DeepEqual(got.reactions, []coredb.Reaction{expectReactionRow(alice, 2, "", "👍")}) {
			t.Error("want the reaction to the remaining message")
		}
		if err := b.send(makeRemoval(dm, "m1", alice, 4)); err != nil {
			t.Fatal(err)
		}
		got, err = b.readChatRows(ctx, dm)
		if err != nil || len(got.reactions) != 0 {
			t.Errorf("want no reactions after the last part is redacted (%v)", err)
		}
	})
}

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
			b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), n)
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
	b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{})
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
	b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), n)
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
	b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{})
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

// The parts below are as mautrix-whatsapp's msgconv converts one. A part with no caption has an empty
// body, since msgconv takes the body from the file name before it names the file; a sticker has no file name.

// klcc is a location's body and formatted body, which msgconv makes from the pin's name, address and map link.
const (
	klccBody      = "Location: " + sink.Sentinel + "\nhttps://maps.google.com/?q=3.15790,101.71200"
	klccFormatted = `Location: <a href="https://maps.google.com/?q=3.15790,101.71200">` + sink.Sentinel + `</a>`
)

// makeVoiceNote returns a voice note of a length, with its waveform, as msgconv converts one.
func makeVoiceNote(uri id.ContentURIString, ms int) *event.MessageEventContent {
	return &event.MessageEventContent{MsgType: event.MsgAudio, FileName: "Voice message.ogg", URL: uri,
		Info: &event.FileInfo{MimeType: "audio/ogg; codecs=opus", Duration: ms}, MSC3245Voice: &event.MSC3245Voice{},
		MSC1767Audio: &event.MSC1767Audio{Duration: ms, Waveform: []int{0, 12, 40, 7}}}
}

// previewCases are a part each, and the kind, length and text of the chat list's preview of it once this side has
// written it. uri names the part's media.
var previewCases = map[string]struct {
	evtType event.Type
	content func(uri id.ContentURIString) *event.MessageEventContent
	extra   map[string]any
	want    *corev1.MessageSummary
}{
	"a photo with its caption": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgImage, Body: "look", FileName: "image.jpg", URL: uri,
			Info: &event.FileInfo{MimeType: "image/jpeg"}}
	}, want: &corev1.MessageSummary{Text: "look", MediaKind: corev1.MediaKind_MEDIA_KIND_PHOTO}},
	"a video": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgVideo, FileName: "video.mp4", URL: uri,
			Info: &event.FileInfo{MimeType: "video/mp4", Duration: 9000}}
	}, want: &corev1.MessageSummary{MediaKind: corev1.MediaKind_MEDIA_KIND_VIDEO}},
	"a GIF with the mark in the part's extra": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgVideo, FileName: "video.mp4", URL: uri,
			Info: &event.FileInfo{MimeType: "video/mp4", Duration: 2000}}
	}, extra: map[string]any{"info": map[string]any{string(event.CapMsgGIF): true}},
		want: &corev1.MessageSummary{MediaKind: corev1.MediaKind_MEDIA_KIND_GIF}},
	"a GIF with the parsed mark": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgVideo, FileName: "video.mp4", URL: uri,
			Info: &event.FileInfo{MimeType: "video/mp4", Duration: 2000, MauGIF: true}}
	}, want: &corev1.MessageSummary{MediaKind: corev1.MediaKind_MEDIA_KIND_GIF}},
	"a voice note with its length": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return makeVoiceNote(uri, 7000)
	}, want: &corev1.MessageSummary{MediaKind: corev1.MediaKind_MEDIA_KIND_VOICE, DurationMs: 7000}},
	"a voice note of a negative length": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return makeVoiceNote(uri, -1000)
	}, want: &corev1.MessageSummary{MediaKind: corev1.MediaKind_MEDIA_KIND_VOICE}},
	"an audio file": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgAudio, FileName: "audio.mp3", URL: uri,
			Info:         &event.FileInfo{MimeType: "audio/mpeg", Duration: 200000},
			MSC1767Audio: &event.MSC1767Audio{Duration: 200000}}
	}, want: &corev1.MessageSummary{MediaKind: corev1.MediaKind_MEDIA_KIND_AUDIO}},
	"a document by its file name": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgFile, FileName: "Q3 report.pdf", URL: uri,
			Info: &event.FileInfo{MimeType: "application/pdf"}}
	}, want: &corev1.MessageSummary{Text: "Q3 report.pdf", MediaKind: corev1.MediaKind_MEDIA_KIND_DOCUMENT}},
	"a document by its caption": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgFile, Body: "the report", FileName: "Q3 report.pdf",
			URL: uri, Info: &event.FileInfo{MimeType: "application/pdf"}}
	}, want: &corev1.MessageSummary{Text: "the report", MediaKind: corev1.MediaKind_MEDIA_KIND_DOCUMENT}},
	"a contact card by its contact's name": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgFile, Body: "Siti Nur.vcf", FileName: "Siti Nur.vcf",
			URL: uri, Info: &event.FileInfo{MimeType: "text/vcard"}}
	}, want: &corev1.MessageSummary{Text: "Siti Nur", MediaKind: corev1.MediaKind_MEDIA_KIND_CONTACT}},
	"a sticker": {evtType: event.EventSticker, content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{URL: uri, Info: &event.FileInfo{MimeType: "image/webp"}}
	}, want: &corev1.MessageSummary{MediaKind: corev1.MediaKind_MEDIA_KIND_STICKER}},
	"a location": {content: func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgLocation, GeoURI: "geo:3.15790,101.71200", Body: klccBody,
			Format: event.FormatHTML, FormattedBody: klccFormatted, Info: &event.FileInfo{ThumbnailURL: uri,
				ThumbnailInfo: &event.FileInfo{MimeType: "image/jpeg", Width: 100, Height: 100}}}
	}, want: &corev1.MessageSummary{MediaKind: corev1.MediaKind_MEDIA_KIND_LOCATION}},
}

func TestEachMediaPartThisSideWritesPreviewsInTheListAsItsKind(t *testing.T) {
	t.Parallel()
	for name, tc := range previewCases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.sendPart(t.Context(), tc.evtType, tc.content, tc.extra); err != nil {
				t.Fatal(err)
			}
			got, err := readPreview(t.Context(), b.store)
			if err != nil {
				t.Fatal(err)
			}
			if got.MediaKind != tc.want.MediaKind || got.DurationMs != tc.want.DurationMs {
				t.Errorf("the preview kind and length = %v, %d ms; want %v, %d ms",
					got.MediaKind, got.DurationMs, tc.want.MediaKind, tc.want.DurationMs)
			}
			if got.Text != tc.want.Text {
				t.Error("the preview text differs from the expected text")
			}
		})
	}
}

// A location's name, address and link are in its body, so its media keeps that; its text, which the timeline shows
// and search indexes, stays empty, as a photo's with no caption does. Its formatted body is the network's raw markup,
// whose link no one has checked, and markup reaches a row only through the one sanitizer, so the media drops it.
func TestALocationKeepsItsPlaceInItsMediaAndNotInItsText(t *testing.T) {
	t.Parallel()
	b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	if err := b.sendPart(t.Context(), event.EventMessage, previewCases["a location"].content, nil); err != nil {
		t.Fatal(err)
	}
	content, text, err := readPart(t.Context(), b)
	if err != nil {
		t.Fatal(err)
	}
	if text != "" || content.Body != klccBody || content.Format != "" || content.FormattedBody != "" ||
		content.GeoURI != "geo:3.15790,101.71200" || content.Info.GetThumbnailInfo().Width != 100 {
		t.Error("want the pin's place and thumbnail in media, with empty row text and markup")
	}
}

// A voice note's media keeps its audio as upstream marks it: its length and its waveform. A negative length, which
// no network means, is kept as none, beside the waveform.
func TestAVoiceNoteKeepsItsAudioAndANegativeLengthAsNone(t *testing.T) {
	t.Parallel()
	for ms, want := range map[int]int{7000: 7000, -1000: 0} {
		b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(b.bridge.Stop)
		if err := b.sendPart(t.Context(), event.EventMessage, func(uri id.ContentURIString) *event.MessageEventContent {
			return makeVoiceNote(uri, ms)
		}, nil); err != nil {
			t.Fatal(err)
		}
		content, _, err := readPart(t.Context(), b)
		if err != nil {
			t.Fatal(err)
		}
		if content.MSC3245Voice == nil || content.Info.Duration != want || content.MSC1767Audio == nil ||
			content.MSC1767Audio.Duration != want || !reflect.DeepEqual(content.MSC1767Audio.Waveform, []int{0, 12, 40, 7}) {
			t.Errorf("a voice note of %d ms: media %+v, audio %+v; want the voice mark, %d ms and the waveform", ms,
				content, content.MSC1767Audio, want)
		}
	}
}

func TestViewLimitedMediaKeepsItsLimitInTheRow(t *testing.T) {
	t.Parallel()
	b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	limit := event.BeeperViewLimitedMedia{Type: "count", Count: 1}
	if err := b.sendPart(t.Context(), event.EventMessage, func(uri id.ContentURIString) *event.MessageEventContent {
		return &event.MessageEventContent{MsgType: event.MsgImage, URL: uri, BeeperViewLimited: &limit}
	}, nil); err != nil {
		t.Fatal(err)
	}
	content, _, err := readPart(t.Context(), b)
	if err != nil {
		t.Fatal(err)
	}
	if content.BeeperViewLimited == nil || *content.BeeperViewLimited != limit {
		t.Error("want the original view limit in the media row")
	}
}

// sendPart has the network send a message of one part in the case's chat, a message part unless an event type is
// named. content and extra are the part's parsed and raw content.
func (b *bridged) sendPart(ctx context.Context, evtType event.Type,
	content func(uri id.ContentURIString) *event.MessageEventContent, extra map[string]any,
) error {
	uri, err := b.bridge.Matrix.GenerateContentURI(ctx, networkid.MediaID("media-1"))
	if err != nil {
		return err
	}
	if evtType.Type == "" {
		evtType = event.EventMessage
	}
	return b.send(&simplevent.PreConvertedMessage{EventMeta: makeEventMeta(dm, bridgev2.RemoteEventMessage, alice, 1),
		ID: "m1", Data: &bridgev2.ConvertedMessage{Parts: []*bridgev2.ConvertedMessagePart{{Type: evtType,
			Content: content(uri), Extra: extra}}}})
}

// readPart reads the media and the text of the case chat's one part, as this side wrote them.
func readPart(ctx context.Context, b *bridged) (*event.MessageEventContent, string, error) {
	got, err := b.readChatRows(ctx, dm)
	if err != nil {
		return nil, "", err
	}
	if len(got.parts) != 1 {
		return nil, "", errors.New("the chat holds no one part")
	}
	var content event.MessageEventContent
	if err := json.Unmarshal([]byte(got.parts[0].MediaJson), &content); err != nil {
		return nil, "", err
	}
	return &content, got.parts[0].Text, nil
}

// errPreviewed ends an observed inbox once its first update has come.
var errPreviewed = errors.New("previewed")

// readPreview reads the summary in the preview of the chat list's one chat, as its first update has it.
func readPreview(ctx context.Context, s *store.Store) (*corev1.MessageSummary, error) {
	var summary *corev1.MessageSummary
	err := s.ObserveInbox(ctx, &corev1.ObserveInboxRequest{Limit: 10}, nil, func(update *corev1.ObserveInboxResponse) error {
		if rows := update.GetRows(); len(rows) == 1 {
			summary = proto.CloneOf(rows[0].GetPreview().GetMessage().GetSummary())
		}
		return errPreviewed
	})
	if !errors.Is(err, errPreviewed) {
		return nil, err
	}
	if summary == nil {
		return nil, errors.New("the list holds no one chat with a message")
	}
	return summary, nil
}

// A file the user sends reaches the network's connector as an open file, which a connector that may rewrite it gets as
// a copy of its own: WhatsApp's converts a photo in place and encrypts its upload over it, and the staged file must
// stay as it was for the user's Retry. No send can take the copy, and it is gone once the connector is done. The
// connector's own error comes back as bridgev2's CallbackError, which it unwraps to tell a file too large from a failed
// upload; the core's errors quote nothing of the file, its name included, and media this side does not stage is
// refused.
func TestAStagedFileReachesTheConnectorAsAFileOnlyACopyOfWhichItMayRewrite(t *testing.T) {
	t.Parallel()
	refused := errors.New("the connector refused the file")
	for name, tc := range map[string]struct {
		uri      id.ContentURIString
		writable bool
		fail     error
		check    func(t *testing.T, err error)
	}{
		"read":      {uri: formatFileURI("photo.jpg")},
		"rewritten": {uri: formatFileURI("photo.jpg"), writable: true},
		"refused by the connector": {uri: formatFileURI("photo.jpg"), writable: true, fail: refused,
			check: func(t *testing.T, err error) {
				if callback, ok := errors.AsType[bridgev2.CallbackError](err); !ok || !errors.Is(callback.Wrapped, refused) {
					t.Errorf("the read failed with %v; want the connector's error as a CallbackError", err)
				}
			}},
		"not staged": {uri: formatFileURI("gone.jpg"), writable: true, check: func(t *testing.T, err error) {
			if err == nil || err.Error() != sensitive.Redacted {
				t.Errorf("the read failed with %v; want %q", err, sensitive.Redacted)
			}
		}},
		"the network's": {uri: "mxc://example.com/photo", check: func(t *testing.T, err error) {
			if !errors.Is(err, errNoMedia) {
				t.Errorf("the read failed with %v; want %v", err, errNoMedia)
			}
		}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			media := t.TempDir()
			staged := filepath.Join(media, "photo.jpg")
			if err := os.WriteFile(staged, []byte(sink.Sentinel), 0o600); err != nil {
				t.Fatal(err)
			}
			bot := &intent{c: &Connector{media: media}}
			var read []byte
			err := bot.DownloadMediaToFile(t.Context(), tc.uri, nil, tc.writable, func(file *os.File) error {
				var err error
				if read, err = io.ReadAll(file); err != nil {
					return err
				}
				if tc.writable {
					if _, err := file.WriteAt([]byte("ciphertext"), 0); err != nil {
						return err
					}
					// A send naming the copy while the connector holds it is refused, as one naming a taken file is.
					if _, err := bot.c.takeStaged(t.Context(), filepath.Base(file.Name()), "$send"); !errors.Is(err,
						errStagedTwice) {
						t.Errorf("a send naming the copy answered %v; want it refused", err)
					}
				}
				return tc.fail
			})
			if tc.check != nil {
				tc.check(t, err)
			} else if err != nil || string(read) != sink.Sentinel {
				t.Errorf("the connector read %q, %v; want the staged file", read, err)
			}
			if kept, err := os.ReadFile(staged); err != nil || string(kept) != sink.Sentinel {
				t.Errorf("the staged file holds %q, %v once read; want it as staged", kept, err)
			}
			if left := listStagedFiles(t, media); !slices.Equal(left, []string{"photo.jpg"}) {
				t.Errorf("the media directory holds %v once read; want the staged file alone", left)
			}
		})
	}
}
