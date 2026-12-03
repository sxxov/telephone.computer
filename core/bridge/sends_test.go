package bridge

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"testing"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/templates"
)

// sendFromApp sends the user's text from this device at their nth time, through the outbox's door.
func (b *bridged) sendFromApp(ctx context.Context, key networkid.PortalKey, n int, body string) error {
	before, err := b.readChatRows(ctx, key)
	if err != nil {
		return err
	}
	_, err = b.matrix.SendViaOutbox(ctx, before.chat.ID, OutboxText{Body: body, At: deriveEventTime(n)})
	return err
}

// expectPendingRow returns the row of a send from this device, at the user's nth time, before the network answers it,
// in a chat that holds no message the user sent from another device: its sender is no id.
func expectPendingRow(n int, body string) coredb.Message {
	return coredb.Message{SortTs: deriveEventTime(n).UnixMilli(), FromMe: true, Text: body,
		Status: corev1.MessageStatus_MESSAGE_STATUS_PENDING}
}

// expectSentRow returns the row of a send from this device that the network took as msg, at the user's nth time, in a
// chat as expectPendingRow's.
func expectSentRow(msg string, n int, body string) coredb.Message {
	return changeRow(expectOwnRow(msg, n, body), func(m *coredb.Message) { m.Sender = "" })
}

// A send from this device is the user's under their id on the network in its chat, which bridgev2 names it by no id
// of: the sender of the latest message the chat holds that the user sent from another device, whose id the network
// may have changed (a phone number, then an id that hides it). A chat that holds none gives no id.
func TestASendFromThisDeviceTakesTheUsersIDInItsChat(t *testing.T) {
	t.Parallel()
	byNumber := bridgev2.EventSender{IsFromMe: true, Sender: "me-number", SenderLogin: login}
	byHiddenID := bridgev2.EventSender{IsFromMe: true, Sender: "me-hidden", SenderLogin: login}
	for name, tc := range map[string]struct {
		events []bridgev2.RemoteEvent
		want   string
	}{
		"a chat the user sent nothing to from another device": {},
		"a chat the user sent to from another device": {
			events: []bridgev2.RemoteEvent{makeMessage(dm, "m2", byNumber, 2, makeText("from my phone"))},
			want:   "me-number",
		},
		"a chat whose id for the user changed": {
			events: []bridgev2.RemoteEvent{makeMessage(dm, "m2", byNumber, 2, makeText("before")),
				makeMessage(dm, "m3", byHiddenID, 3, makeText("after"))},
			want: "me-hidden",
		},
		"a chat whose id for the user changed, the newest message first": {
			events: []bridgev2.RemoteEvent{makeMessage(dm, "m3", byHiddenID, 3, makeText("after")),
				makeMessage(dm, "m2", byNumber, 2, makeText("before"))},
			want: "me-hidden",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), &world{
				send: func(*bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
					return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: "s1", Timestamp: deriveEventTime(9)}}, nil
				}})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.send(append([]bridgev2.RemoteEvent{makeMessage(dm, "m1", alice, 1, makeText("hi"))},
				tc.events...)...); err != nil {
				t.Fatal(err)
			}
			if err := b.sendFromApp(t.Context(), dm, 9, "hello"); err != nil {
				t.Fatal(err)
			}
			got, err := b.readChatRows(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			if last := got.parts[len(got.parts)-1]; last.Text != "hello" || last.Sender != tc.want {
				t.Errorf("the send's row is %q from %q; want %q from %q", last.Text, last.Sender, "hello", tc.want)
			}
		})
	}
}

// A send from this device ends as bridgev2 reports it: the network took it, and its row takes the network's message id
// and is sent; or the network refused it, temporarily or for good, and its row fails with the reason's code alone,
// never the text of the network's error or of bridgev2's message. A reason that is none of mautrix's codes is the
// generic code.
func TestASendFromThisDeviceEndsAsTheNetworkAnswered(t *testing.T) {
	t.Parallel()
	refused := errors.New("refused " + sink.Sentinel)
	for name, tc := range map[string]struct {
		send func(*bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error)
		want coredb.Message
	}{
		"the network takes it": {
			send: func(msg *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
				return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: "s1", SenderID: me.Sender,
					Timestamp: deriveEventTime(9)}}, nil
			},
			want: expectSentRow("s1", 9, "hello"),
		},
		"the network refuses it, for now": {
			send: func(*bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) { return nil, refused },
			want: changeRow(expectPendingRow(9, "hello"), func(m *coredb.Message) {
				m.Status, m.Failure = corev1.MessageStatus_MESSAGE_STATUS_FAILED_RETRYABLE,
					string(event.MessageStatusGenericError)
			}),
		},
		"the network refuses it for good": {
			send: func(*bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
				return nil, bridgev2.MessageStatus{Status: event.MessageStatusFail, InternalError: refused,
					ErrorReason: event.MessageStatusUnsupported, Message: sink.Sentinel, IsCertain: true}
			},
			want: changeRow(expectPendingRow(9, "hello"), func(m *coredb.Message) {
				m.Status, m.Failure = corev1.MessageStatus_MESSAGE_STATUS_FAILED_PERMANENT,
					string(event.MessageStatusUnsupported)
			}),
		},
		"the network refuses it, with a reason no code names": {
			send: func(*bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
				return nil, bridgev2.MessageStatus{Status: event.MessageStatusFail, InternalError: refused,
					ErrorReason: event.MessageStatusReason("refused " + sink.Sentinel), IsCertain: true}
			},
			want: changeRow(expectPendingRow(9, "hello"), func(m *coredb.Message) {
				m.Status, m.Failure = corev1.MessageStatus_MESSAGE_STATUS_FAILED_PERMANENT,
					string(event.MessageStatusGenericError)
			}),
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), &world{send: tc.send})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
				t.Fatal(err)
			}
			if err := b.sendFromApp(t.Context(), dm, 9, "hello"); err != nil {
				t.Fatal(err)
			}
			got, err := b.readChatRows(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			if want := []coredb.Message{expectReceivedRow("m1", 1, "hi"), tc.want}; !reflect.DeepEqual(got.parts, want) {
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
		"bridgev2's command prefix and a command": "!bridge help " + sink.Sentinel,
		"bridgev2's command prefix alone":         "!bridge",
		"another bridge's command prefix":         "!wa " + sink.Sentinel,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			var bodies []string
			send := func(msg *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
				bodies = append(bodies, msg.Content.Body)
				return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: "s1", SenderID: me.Sender,
					Timestamp: deriveEventTime(9)}}, nil
			}
			b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), &world{send: send})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
				t.Fatal(err)
			}
			if err := b.sendFromApp(t.Context(), dm, 9, body); err != nil {
				t.Fatal(err)
			}
			got, err := b.readChatRows(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			want := []coredb.Message{expectReceivedRow("m1", 1, "hi"), expectSentRow("s1", 9, body)}
			if !reflect.DeepEqual(got.parts, want) {
				t.Errorf("parts %+v; want %+v", got.parts, want)
			}
			if want := []string{body}; !reflect.DeepEqual(bodies, want) {
				t.Errorf("the network was sent %q; want %q", bodies, want)
			}
		})
	}
}

// reactFromApp is the user reacting with emoji to m1 from this device at their nth time, through the outbox's door.
func (b *bridged) reactFromApp(ctx context.Context, n int, emoji string) error {
	chat, err := b.readChatRows(ctx, dm)
	if err != nil {
		return err
	}
	return b.matrix.ReactViaOutbox(ctx, chat.chat.ID, OutboxPart{Message: "m1"}, emoji, deriveEventTime(n))
}

// unreactFromApp is the user taking back from this device, at their nth time, the reaction whose row holds emoji: the
// door names it by what the row holds.
func (b *bridged) unreactFromApp(ctx context.Context, n int, emoji string) error {
	chat, err := b.readChatRows(ctx, dm)
	if err != nil {
		return err
	}
	for _, r := range chat.reactions {
		if r.Sender == string(me.Sender) && r.Emoji == emoji {
			return b.matrix.UnreactViaOutbox(ctx, chat.chat.ID, OutboxReaction{To: OutboxPart{Message: r.SourceID},
				Sender:  r.Sender,
				EmojiID: r.EmojiID}, deriveEventTime(n))
		}
	}
	return fmt.Errorf("no row of the user's reaction %q", emoji)
}

// reactionCase is a case of the user's reactions from this device: on a network where a sender reacts more than once
// (many), the steps the user takes, the reactions then in the chat, and what reached the network.
type reactionCase struct {
	many  bool
	steps func(*bridged, context.Context) error
	want  []coredb.Reaction
	// reacted is what reached the network, in turn: each reaction's emoji, and "" for each taken back.
	reacted []string
}

// reactionCases are TestTheUsersReactionFromThisDeviceIsARowOfItsChat's.
var reactionCases = map[string]reactionCase{
	"a reaction": {
		steps:   func(b *bridged, ctx context.Context) error { return b.reactFromApp(ctx, 3, "👍") },
		want:    []coredb.Reaction{expectReactionRow(alice, 2, "", "😂"), expectReactionRow(me, 3, "", "👍")},
		reacted: []string{"👍"},
	},
	"a new reaction replaces the user's": {
		steps: func(b *bridged, ctx context.Context) error {
			return errors.Join(b.reactFromApp(ctx, 3, "👍"), b.reactFromApp(ctx, 4, "❤️"))
		},
		want:    []coredb.Reaction{expectReactionRow(alice, 2, "", "😂"), expectReactionRow(me, 4, "", "❤️")},
		reacted: []string{"👍", "❤️"},
	},
	// A double tap, or a retry: bridgev2 has the reaction already, sends nothing and answers that it is done, and
	// the row stands as the first made it.
	"the same reaction twice": {
		steps: func(b *bridged, ctx context.Context) error {
			return errors.Join(b.reactFromApp(ctx, 3, "👍"), b.reactFromApp(ctx, 4, "👍"))
		},
		want:    []coredb.Reaction{expectReactionRow(alice, 2, "", "😂"), expectReactionRow(me, 3, "", "👍")},
		reacted: []string{"👍"},
	},
	"a reaction taken back": {
		steps: func(b *bridged, ctx context.Context) error {
			if err := b.reactFromApp(ctx, 3, "👍"); err != nil {
				return err
			}
			return b.unreactFromApp(ctx, 4, "👍")
		},
		want:    []coredb.Reaction{expectReactionRow(alice, 2, "", "😂")},
		reacted: []string{"👍", ""},
	},
	"on a network where a sender reacts more than once, each reaction is kept": {
		many: true,
		steps: func(b *bridged, ctx context.Context) error {
			return errors.Join(b.reactFromApp(ctx, 3, "👍"), b.reactFromApp(ctx, 4, "❤️"))
		},
		want: []coredb.Reaction{expectReactionRow(alice, 2, "", "😂"), expectReactionRow(me, 4, "❤️", "❤️"),
			expectReactionRow(me, 3, "👍", "👍")},
		reacted: []string{"👍", "❤️"},
	},
	"on a network where a sender reacts more than once, the reaction taken back alone goes": {
		many: true,
		steps: func(b *bridged, ctx context.Context) error {
			if err := errors.Join(b.reactFromApp(ctx, 3, "👍"), b.reactFromApp(ctx, 4, "❤️")); err != nil {
				return err
			}
			return b.unreactFromApp(ctx, 5, "👍")
		},
		want:    []coredb.Reaction{expectReactionRow(alice, 2, "", "😂"), expectReactionRow(me, 4, "❤️", "❤️")},
		reacted: []string{"👍", "❤️", ""},
	},
}

// The user's reaction from this device is a row of its chat once the network has it, keyed as the network keys it,
// so taking it back from this device finds it; and taking it back removes its row. A contact's reaction stays.
func TestTheUsersReactionFromThisDeviceIsARowOfItsChat(t *testing.T) {
	t.Parallel()
	for name, tc := range reactionCases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			n := &world{manyReactions: tc.many}
			b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), n)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi")),
				makeReaction("m1", alice, 2, "", "😂")); err != nil {
				t.Fatal(err)
			}
			if err := tc.steps(b, t.Context()); err != nil {
				t.Fatal(err)
			}
			got, err := b.readChatRows(t.Context(), dm)
			if err != nil || !reflect.DeepEqual(got.reactions, tc.want) {
				t.Errorf("reactions %+v, %v; want %+v", got.reactions, err, tc.want)
			}
			if !reflect.DeepEqual(n.reacted, tc.reacted) {
				t.Errorf("the network was sent %q; want %q", n.reacted, tc.reacted)
			}
			if logged := b.errors.String(); logged != "" {
				t.Errorf("bridgev2 or this side logged errors: %s", logged)
			}
		})
	}
}
