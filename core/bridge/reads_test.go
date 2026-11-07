package bridge

import (
	"reflect"
	"testing"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/shared/sqlitetest"
)

// readUpTo is a sender's read of a chat up to a message, on any of their devices.
func readUpTo(msg networkid.MessageID, sender bridgev2.EventSender, n int) *simplevent.Receipt {
	return &simplevent.Receipt{EventMeta: in(dm, bridgev2.RemoteEventReadReceipt, sender, n), LastTarget: msg}
}

// deliveredTo is a contact's device receiving the user's message.
func deliveredTo(msg networkid.MessageID, sender bridgev2.EventSender, n int) *simplevent.Receipt {
	return &simplevent.Receipt{EventMeta: in(dm, bridgev2.RemoteEventDeliveryReceipt, sender, n),
		Targets: []networkid.MessageID{msg}}
}

// markedUnread is the user marking the chat unread, or no longer, on any device.
func markedUnread(unread bool, n int) *simplevent.MarkUnread {
	return &simplevent.MarkUnread{EventMeta: in(dm, bridgev2.RemoteEventMarkUnread, me, n), Unread: unread}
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
			events:   []bridgev2.RemoteEvent{readUpTo("m2", me, 4)},
			statuses: []corev1.MessageStatus{statusRead, statusRead, statusSent},
		},
		"a read up to an older message leaves the newer unread": {
			events:   []bridgev2.RemoteEvent{readUpTo("m1", me, 4)},
			statuses: []corev1.MessageStatus{statusRead, statusDelivered, statusSent}, unread: 1,
		},
		"the contact's device delivers the user's message": {
			events:   []bridgev2.RemoteEvent{deliveredTo("m3", alice, 4)},
			statuses: []corev1.MessageStatus{statusDelivered, statusDelivered, statusDelivered}, unread: 2,
		},
		"the user marks the chat unread": {
			events:   []bridgev2.RemoteEvent{readUpTo("m2", me, 4), markedUnread(true, 5)},
			statuses: []corev1.MessageStatus{statusRead, statusRead, statusSent}, markedUnread: true,
		},
		"a read clears the mark": {
			events:   []bridgev2.RemoteEvent{markedUnread(true, 4), readUpTo("m2", me, 5)},
			statuses: []corev1.MessageStatus{statusRead, statusRead, statusSent},
		},
		"the user takes the mark back": {
			events:   []bridgev2.RemoteEvent{markedUnread(true, 4), markedUnread(false, 5)},
			statuses: []corev1.MessageStatus{statusDelivered, statusDelivered, statusSent}, unread: 2,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			dmType := database.RoomTypeDM
			b, err := start(t.Context(), coreSQLite.Open(t), sqlitetest.Empty.Open(t),
				&network{info: bridgev2.ChatInfo{Type: &dmType}})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			// The user's message, sent on the network before Alice's arrived, is the newest here: it reads nothing.
			if err := b.send(sent(dm, "m3", me, 0, text("c")), sent(dm, "m1", alice, 1, text("a")),
				sent(dm, "m2", alice, 2, text("b"))); err != nil {
				t.Fatal(err)
			}
			if err := b.send(tc.events...); err != nil {
				t.Fatal(err)
			}
			got, err := b.read(t.Context(), dm)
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
