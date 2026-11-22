package bridge

import (
	"context"
	"errors"
	"reflect"
	"testing"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/sqlitetest"
)

// sendFromApp is the user sending text from this device at their nth time, as the outbox sends it: a pending row of
// its own, then its message event, queued for bridgev2 under the row's event id.
func (b *bridged) sendFromApp(ctx context.Context, key networkid.PortalKey, n int, body string) error {
	before, err := b.read(ctx, key)
	if err != nil {
		return err
	}
	chat := before.chat.ID
	var rowid int64
	if err := b.store.Write(ctx, func(q *coredb.Queries) error {
		rowid, err = q.InsertMessage(ctx, coredb.InsertMessageParams{ChatID: chat, SortTs: at(n).UnixMilli(),
			Sender: string(me.Sender), FromMe: true, Text: body, Status: corev1.MessageStatus_MESSAGE_STATUS_PENDING})
		return err
	}); err != nil {
		return err
	}
	res := b.bridge.QueueMatrixEvent(ctx, &event.Event{Type: event.EventMessage, ID: SendEventID(chat, rowid),
		RoomID: roomID(chat), Sender: UserID, Timestamp: at(n).UnixMilli(),
		Content: event.Content{Parsed: &event.MessageEventContent{MsgType: event.MsgText, Body: body}}})
	if !res.Success && res.Error == nil {
		return errors.New("bridgev2 ignored the send")
	}
	return nil
}

// pending is the row of a send from this device, at the user's nth time, before the network answers it.
func pending(n int, body string) coredb.Message {
	return coredb.Message{SortTs: at(n).UnixMilli(), Sender: string(me.Sender), FromMe: true, Text: body,
		Status: corev1.MessageStatus_MESSAGE_STATUS_PENDING}
}

// A send from this device ends as bridgev2 reports it: the network took it, and its row takes the network's message id
// and is sent; or the network refused it, for now or for good, and its row fails with the reason's code alone, never
// the text of the network's error or of bridgev2's message. A reason that is none of mautrix's codes is the generic
// code.
func TestASendFromThisDeviceEndsAsTheNetworkAnswered(t *testing.T) {
	t.Parallel()
	refused := errors.New("refused " + logtest.Sentinel)
	for name, tc := range map[string]struct {
		send func(*bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error)
		want coredb.Message
	}{
		"the network takes it": {
			send: func(msg *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
				return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: "s1", SenderID: me.Sender,
					Timestamp: at(9)}}, nil
			},
			want: own("s1", 9, "hello"),
		},
		"the network refuses it, for now": {
			send: func(*bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) { return nil, refused },
			want: with(pending(9, "hello"), func(m *coredb.Message) {
				m.Status, m.Failure = corev1.MessageStatus_MESSAGE_STATUS_FAILED_RETRYABLE,
					string(event.MessageStatusGenericError)
			}),
		},
		"the network refuses it for good": {
			send: func(*bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
				return nil, bridgev2.MessageStatus{Status: event.MessageStatusFail, InternalError: refused,
					ErrorReason: event.MessageStatusUnsupported, Message: logtest.Sentinel, IsCertain: true}
			},
			want: with(pending(9, "hello"), func(m *coredb.Message) {
				m.Status, m.Failure = corev1.MessageStatus_MESSAGE_STATUS_FAILED_PERMANENT,
					string(event.MessageStatusUnsupported)
			}),
		},
		"the network refuses it, with a reason no code names": {
			send: func(*bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
				return nil, bridgev2.MessageStatus{Status: event.MessageStatusFail, InternalError: refused,
					ErrorReason: event.MessageStatusReason("refused " + logtest.Sentinel), IsCertain: true}
			},
			want: with(pending(9, "hello"), func(m *coredb.Message) {
				m.Status, m.Failure = corev1.MessageStatus_MESSAGE_STATUS_FAILED_PERMANENT,
					string(event.MessageStatusGenericError)
			}),
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b, err := start(t.Context(), coreSQLite.Open(t), sqlitetest.Empty.Open(t), &network{send: tc.send})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.send(sent(dm, "m1", alice, 1, text("hi"))); err != nil {
				t.Fatal(err)
			}
			if err := b.sendFromApp(t.Context(), dm, 9, "hello"); err != nil {
				t.Fatal(err)
			}
			got, err := b.read(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			if want := []coredb.Message{received("m1", 1, "hi"), tc.want}; !reflect.DeepEqual(got.parts, want) {
				t.Errorf("parts %+v; want %+v", got.parts, want)
			}
		})
	}
}

// What the user writes reaches the network as written, whatever it starts with: bridgev2 takes no message in a chat
// for a command to the bridge, so text that starts as a bridge command would is sent like any other.
func TestTextThatLooksLikeABridgeCommandIsSentAsWritten(t *testing.T) {
	t.Parallel()
	for name, body := range map[string]string{
		"bridgev2's command prefix and a command": "!bridge help " + logtest.Sentinel,
		"bridgev2's command prefix alone":         "!bridge",
		"another bridge's command prefix":         "!wa " + logtest.Sentinel,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			var bodies []string
			send := func(msg *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
				bodies = append(bodies, msg.Content.Body)
				return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: "s1", SenderID: me.Sender,
					Timestamp: at(9)}}, nil
			}
			b, err := start(t.Context(), coreSQLite.Open(t), sqlitetest.Empty.Open(t), &network{send: send})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.send(sent(dm, "m1", alice, 1, text("hi"))); err != nil {
				t.Fatal(err)
			}
			if err := b.sendFromApp(t.Context(), dm, 9, body); err != nil {
				t.Fatal(err)
			}
			got, err := b.read(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			if want := []coredb.Message{received("m1", 1, "hi"), own("s1", 9, body)}; !reflect.DeepEqual(got.parts,
				want) {
				t.Errorf("parts %+v; want %+v", got.parts, want)
			}
			if want := []string{body}; !reflect.DeepEqual(bodies, want) {
				t.Errorf("the network was sent %q; want %q", bodies, want)
			}
		})
	}
}
