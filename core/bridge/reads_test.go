package bridge

import (
	"errors"
	"reflect"
	"testing"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"
	"maunium.net/go/mautrix/event"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/templates"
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
			b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t),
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

// A read in this app reads the chat here up to a part, as a read on another device does, and bridgev2 sends it to the
// network as the read of that exact message.
func TestAReadInThisAppReadsTheChatAndReachesTheNetwork(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		upTo     networkid.MessageID
		statuses []corev1.MessageStatus // of m1 and m2, which Alice sent
		unread   int64
	}{
		"up to the newest": {upTo: "m2", statuses: []corev1.MessageStatus{statusRead, statusRead}},
		"up to an older message": {
			upTo: "m1", statuses: []corev1.MessageStatus{statusRead, statusDelivered}, unread: 1,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			dmType := database.RoomTypeDM
			n := &world{info: bridgev2.ChatInfo{Type: &dmType}}
			b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), n)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("a")),
				makeMessage(dm, "m2", alice, 2, makeText("b"))); err != nil {
				t.Fatal(err)
			}
			before, err := b.readChatRows(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			if err := b.matrix.ReadViaOutbox(t.Context(), before.chat.ID, string(tc.upTo), "", deriveEventTime(3)); err != nil {
				t.Fatal(err)
			}
			if logged := b.errors.String(); logged != "" {
				t.Fatalf("bridgev2 logged errors: %s", logged)
			}
			got, err := b.readChatRows(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			statuses := make([]corev1.MessageStatus, len(got.parts))
			for i, p := range got.parts {
				statuses[i] = p.Status
			}
			if want := []networkid.MessageID{tc.upTo}; !reflect.DeepEqual(n.read, want) {
				t.Errorf("the network was told of reads up to %v; want %v", n.read, want)
			}
			if !reflect.DeepEqual(statuses, tc.statuses) || got.chat.Unread != tc.unread {
				t.Errorf("statuses %v, %d unread; want %v, %d", statuses, got.chat.Unread, tc.statuses, tc.unread)
			}
		})
	}
}

// A read bridgev2 fails on returns an error whose text is a constant, since bridgev2's can quote what it was handed,
// the network's ids among it; errors.Is still sees bridgev2's error and the cause it wraps.
func TestAReadBridgev2FailsOnReturnsNoneOfItsText(t *testing.T) {
	t.Parallel()
	s, upstream := coreSQLite.Open(t), templates.Empty.Open(t)
	b, err := start(t.Context(), s, upstream, &world{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	// A chat whose portal bridgev2 has yet to load, so it looks it up in its database, which is closed.
	var chat int64
	if err := s.Write(t.Context(), func(q *coredb.Queries) error {
		account, err := q.ReadAccount(t.Context(), coredb.ReadAccountParams{Network: testNetwork, LoginID: string(login)})
		if err != nil {
			return err
		}
		chat, err = q.UpsertChat(t.Context(), coredb.UpsertChatParams{Key: canon.FormatChatKey(testNetwork, string(login),
			sink.Sentinel), AccountID: account, Capabilities: "{}"})
		return err
	}); err != nil {
		t.Fatal(err)
	}
	if err := upstream.Close(); err != nil {
		t.Fatal(err)
	}
	closed := upstream.PingContext(t.Context())
	err = b.matrix.ReadViaOutbox(t.Context(), chat, sink.Sentinel, "", deriveEventTime(1))
	if want := "read: " + sensitive.Redacted; err == nil || err.Error() != want {
		t.Fatalf("Read returned %v, want %s", err, want)
	}
	if !errors.Is(err, bridgev2.ErrDatabaseError) || !errors.Is(err, closed) {
		t.Errorf("errors.Is sees neither bridgev2's error nor its cause (%v) in Read's", closed)
	}
}

// A delivery that fails to record is logged, and the line holds none of the message: not its body, its id or the
// contact's id. bridgev2's event ids hold the message's ids, so this test, not the content analyzer, keeps them out.
func TestADeliveryThatFailsToRecordLogsNoneOfTheMessage(t *testing.T) {
	t.Parallel()
	side := sink.New(t)
	s := coreSQLite.Open(t)
	dmType := database.RoomTypeDM
	b, err := startLogging(t.Context(), s, templates.Empty.Open(t), &world{info: bridgev2.ChatInfo{Type: &dmType}},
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
			b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t),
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
