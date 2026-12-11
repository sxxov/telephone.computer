package bridge

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"syscall"
	"testing"
	"testing/synctest"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/status"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/network"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/sensitive"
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
		Status: corev1.MessageStatus_MESSAGE_STATUS_PENDING, Kind: corev1.RowKind_ROW_KIND_MESSAGE}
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
			b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{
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
			b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{send: tc.send})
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
			if want := []coredb.Message{expectReadRow("m1", 1, "hi"), tc.want}; !reflect.DeepEqual(got.parts, want) {
				t.Errorf("parts %+v; want %+v", got.parts, want)
			}
		})
	}
}

// A send goes under the id its network names it by from the tap, which its row keeps as its command id: the network
// takes that id, and the same row dispatched again is answered with the part already sent, reaching the network no
// second time and leaving the row sent.
func TestASendDispatchedTwiceReachesTheNetworkOnce(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		// took are the ids the network took the user's sends under, in turn. bridgev2 hands each send to the client in the
		// call that queues it.
		var took []networkid.RawTransactionID
		b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{
			send: func(msg *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
				took = append(took, msg.InputTransactionID)
				return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: networkid.MessageID(msg.InputTransactionID),
					SenderID: me.Sender, Timestamp: deriveEventTime(9)}}, nil
			}})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(b.bridge.Stop)
		if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
			t.Fatal(err)
		}
		before, err := b.readChatRows(t.Context(), dm)
		if err != nil {
			t.Fatal(err)
		}
		rowid, err := b.matrix.SendViaOutbox(t.Context(), before.chat.ID, OutboxText{Body: "hello", At: deriveEventTime(9)})
		if err != nil {
			t.Fatal(err)
		}
		readRow := func() coredb.Message {
			var parts []coredb.Message
			if err := b.store.Read(t.Context(), func(q *coredb.Queries) (err error) {
				parts, err = q.ListChatParts(t.Context(), before.chat.ID)
				return err
			}); err != nil {
				t.Fatal(err)
			}
			for _, part := range parts {
				if part.Rowid == rowid {
					return part
				}
			}
			t.Fatalf("no row %d", rowid)
			return coredb.Message{}
		}
		sent := readRow()
		again, err := buildMessageEvent(before.chat.ID, id.EventID(sent.CommandID.String), rowContent{text: sent.Text},
			OutboxPart{}, time.UnixMilli(sent.SortTs))
		if err != nil {
			t.Fatal(err)
		}
		if err := b.matrix.releaseIgnoredSend(t.Context(), rowid, b.matrix.dispatch(t.Context(), again)); err != nil {
			t.Errorf("the second dispatch answered %v; want the part already sent", err)
		}
		row := readRow()
		command, named := strings.CutPrefix(row.CommandID.String, database.NetworkTxnMXIDPrefix)
		if !named || len(took) != 1 || took[0] != networkid.RawTransactionID(command) {
			t.Errorf("the network took %q for the row's command id %q; want it once, under that id", took,
				row.CommandID.String)
		}
		if row.Status != corev1.MessageStatus_MESSAGE_STATUS_SENT || row.SourceID.String != command {
			t.Errorf("the row is %v as %q; want sent as %q", row.Status, row.SourceID.String, command)
		}
		if logged := b.errors.String(); logged != "" {
			t.Errorf("logged %s", logged)
		}
	})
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
			b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{send: send})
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
			want := []coredb.Message{expectReadRow("m1", 1, "hi"), expectSentRow("s1", 9, body)}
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
			// The chat names the user among its members, as a network's chat does: bridgev2 keeps a reaction's sender
			// as a reference to a member's row, so a reaction by a user no chat names is refused.
			members := bridgev2.ChatMemberMap{}.Set(bridgev2.ChatMember{EventSender: me}).
				Set(bridgev2.ChatMember{EventSender: alice})
			n := &world{manyReactions: tc.many, info: bridgev2.ChatInfo{Members: &bridgev2.ChatMemberList{MemberMap: members}}}
			b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), n)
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

// What the user does in a chat reaches the network at a human pace (C130), one thing at a time across every chat: a
// send or reaction goes at once when the door has been quiet for sendGap, and otherwise waits until sendGap after the
// one before it began. A read is no send, and goes at once.
func TestTheOutboxSendsAtAHumanPaceAcrossChats(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		start0 := time.Now()
		var went []time.Duration
		n := &world{send: func(*bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
			went = append(went, time.Since(start0))
			return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: networkid.MessageID(fmt.Sprintf("s%d", len(went))),
				SenderID: me.Sender, Timestamp: deriveEventTime(9)}}, nil
		}}
		b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), n)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(b.bridge.Stop)
		if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi")),
			makeMessage(family, "g1", alice, 1, makeText("hi all"))); err != nil {
			t.Fatal(err)
		}
		if err := b.sendFromApp(t.Context(), dm, 9, "hello"); err != nil {
			t.Fatal(err)
		}
		if err := b.sendFromApp(t.Context(), family, 10, "hello all"); err != nil {
			t.Fatal(err)
		}
		chat, err := b.readChatRows(t.Context(), dm)
		if err != nil {
			t.Fatal(err)
		}
		err = b.matrix.ReactViaOutbox(t.Context(), chat.chat.ID, OutboxPart{Message: "m1"}, "👍", deriveEventTime(11))
		if err != nil {
			t.Fatal(err)
		}
		reacted := time.Since(start0)
		if err := b.matrix.ReadViaOutbox(t.Context(), chat.chat.ID, "m1", "", deriveEventTime(12)); err != nil {
			t.Fatal(err)
		}
		if read := time.Since(start0); read != reacted {
			t.Errorf("the read went %v after the reaction; want at once", read-reacted)
		}
		time.Sleep(2 * sendGap)
		if err := b.sendFromApp(t.Context(), dm, 13, "later"); err != nil {
			t.Fatal(err)
		}
		want := []time.Duration{0, sendGap, 4 * sendGap}
		if !reflect.DeepEqual(went, want) || reacted != 2*sendGap {
			t.Errorf("sends went at %v and the reaction at %v; want %v and %v", went, reacted, want, 2*sendGap)
		}
	})
}

// A send whose context ends while it waits for its turn at the door reaches no network, and the outbox lets it go: its
// row stays pending, and is not unknown at the next start, as a send whose dispatch had begun would be.
func TestASendWhoseContextEndsAtTheDoorIsLetGo(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		s, err := store.Open(t.Context(), filepath.Join(dir, "core.sqlite"))
		if err != nil {
			t.Fatal(err)
		}
		upstream, err := store.OpenNetwork(filepath.Join(dir, "network.sqlite"))
		if err != nil {
			t.Fatal(err)
		}
		b, err := start(t.Context(), s, upstream, &world{send: func(*bridgev2.MatrixMessage) (
			*bridgev2.MatrixMessageResponse, error,
		) {
			return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: "s1", SenderID: me.Sender,
				Timestamp: deriveEventTime(9)}}, nil
		}})
		if err != nil {
			t.Fatal(err)
		}
		if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
			t.Fatal(err)
		}
		if err := b.sendFromApp(t.Context(), dm, 9, "hello"); err != nil {
			t.Fatal(err)
		}
		// The door is busy for sendGap after the first send; this one's context ends before its turn.
		ctx, cancel := context.WithTimeout(t.Context(), sendGap/2)
		defer cancel()
		if err := b.sendFromApp(ctx, dm, 10, "bye"); !errors.Is(err, errNotQueued) {
			t.Errorf("the send answered %v; want that bridgev2 took no action", err)
		}
		b.bridge.Stop()
		if err := s.Close(); err != nil {
			t.Fatal(err)
		}
		if s, err = store.Open(t.Context(), filepath.Join(dir, "core.sqlite")); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if err := s.Close(); err != nil {
				t.Error(err)
			}
		})
		got, err := (&bridged{store: s}).readChatRows(t.Context(), dm)
		if err != nil {
			t.Fatal(err)
		}
		want := []coredb.Message{expectReadRow("m1", 1, "hi"), expectSentRow("s1", 9, "hello"),
			expectPendingRow(10, "bye")}
		if !reflect.DeepEqual(got.parts, want) {
			t.Errorf("parts %+v; want %+v", got.parts, want)
		}
	})
}

// A send that panics at the door still hands the door on: the next send through it goes, sendGap after the first
// began.
func TestASendThatPanicsAtTheDoorHandsItOn(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		c := New(nil, t.TempDir(), nil)
		func() {
			defer func() { _ = recover() }()
			_ = c.runInTurn(t.Context(), func() bool { panic("the network panicked") })
		}()
		ctx, cancel := context.WithTimeout(t.Context(), sendGap)
		defer cancel()
		if err := c.runInTurn(ctx, func() bool { return true }); err != nil {
			t.Errorf("the send after the panic answered %v; want it gone", err)
		}
	})
}

// expectWaitingRow returns the row of a send from this device, at the user's nth time, that waits for its login to
// connect, in a chat as expectPendingRow's.
func expectWaitingRow(n int, body string) coredb.Message {
	return changeRow(expectPendingRow(n, body), func(m *coredb.Message) {
		m.Status = corev1.MessageStatus_MESSAGE_STATUS_WAITING_NETWORK
	})
}

// A send the user makes while their login is not logged in reaches no network, as bridgev2 hands it to no client: it
// waits for the network, and a later send to its chat waits behind it. A restart in between leaves them waiting, since
// neither was dispatched. Once the login connects they go, in the order the user sent them, and end as the network
// answered.
func TestASendWaitsForItsLoginToConnectThenGoes(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		// went are the bodies of the sends that reached the network, in turn.
		var went []string
		open := func() (*store.Store, *bridged, *world) {
			s, err := store.Open(t.Context(), filepath.Join(dir, "core.sqlite"))
			if err != nil {
				t.Fatal(err)
			}
			upstream, err := store.OpenNetwork(filepath.Join(dir, "network.sqlite"))
			if err != nil {
				t.Fatal(err)
			}
			n := &world{}
			n.send = func(msg *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
				went = append(went, msg.Content.Body)
				return &bridgev2.MatrixMessageResponse{DB: &database.Message{
					ID: networkid.MessageID(fmt.Sprintf("s%d", len(went))), SenderID: me.Sender, Timestamp: deriveEventTime(9),
				}}, nil
			}
			b, err := start(t.Context(), s, upstream, n)
			if err != nil {
				t.Fatal(err)
			}
			return s, b, n
		}
		s, b, n := open()
		if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
			t.Fatal(err)
		}
		n.offline.Store(true)
		for i, body := range []string{"hello", "bye"} {
			if err := b.sendFromApp(t.Context(), dm, 9+i, body); err != nil {
				t.Fatal(err)
			}
		}
		synctest.Wait()
		waits := []coredb.Message{expectReadRow("m1", 1, "hi"), expectWaitingRow(9, "hello"), expectWaitingRow(10, "bye")}
		got, err := b.readChatRows(t.Context(), dm)
		if err != nil || !reflect.DeepEqual(got.parts, waits) || len(went) != 0 {
			t.Errorf("offline: parts %+v, %v and the network had %q; want %+v and nothing", got.parts, err, went, waits)
		}
		b.bridge.Stop()
		if err := s.Close(); err != nil {
			t.Fatal(err)
		}

		s, b, _ = open()
		t.Cleanup(func() {
			b.bridge.Stop()
			if err := s.Close(); err != nil {
				t.Error(err)
			}
		})
		if got, err = b.readChatRows(t.Context(), dm); err != nil || !reflect.DeepEqual(got.parts, waits) {
			t.Errorf("restarted: parts %+v, %v; want %+v", got.parts, err, waits)
		}
		connected := status.BridgeState{StateEvent: status.StateConnected}.Fill(b.login)
		if err := b.bridge.Matrix.SendBridgeStatus(t.Context(), &connected); err != nil {
			t.Fatal(err)
		}
		// The second goes in its turn at the door, sendGap after the first.
		time.Sleep(sendGap)
		synctest.Wait()
		if got, err = b.readChatRows(t.Context(), dm); err != nil {
			t.Fatal(err)
		}
		want := []coredb.Message{expectReadRow("m1", 1, "hi"), expectSentRow("s1", 9, "hello"),
			expectSentRow("s2", 10, "bye")}
		if !reflect.DeepEqual(got.parts, want) || !reflect.DeepEqual(went, []string{"hello", "bye"}) {
			t.Errorf("connected: parts %+v and the network had %q; want %+v and hello, bye", got.parts, went, want)
		}
	})
}

// A send the user makes while their login is signed out, which no connection ends, fails as bridgev2 answered,
// rather than waiting for a connection: the user signs in again before any send goes.
func TestASendOfASignedOutLoginFailsRatherThanWaits(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		n := &world{}
		b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), n)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(b.bridge.Stop)
		if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
			t.Fatal(err)
		}
		signedOut := status.BridgeState{StateEvent: status.StateBadCredentials}.Fill(b.login)
		if err := b.bridge.Matrix.SendBridgeStatus(t.Context(), &signedOut); err != nil {
			t.Fatal(err)
		}
		n.offline.Store(true)
		if err := b.sendFromApp(t.Context(), dm, 9, "hello"); err != nil {
			t.Fatal(err)
		}
		got, err := b.readChatRows(t.Context(), dm)
		if err != nil {
			t.Fatal(err)
		}
		if last := got.parts[len(got.parts)-1]; last.Status != corev1.MessageStatus_MESSAGE_STATUS_FAILED_RETRYABLE {
			t.Errorf("the send is %s; want failed for now", last.Status)
		}
	})
}

// A login that connects after bridgev2 refused a send, as it was not logged in, but before the send's wait is written,
// finds no send waiting as it connects: the send goes once its wait is written all the same, rather than waiting for
// the next connection.
func TestASendRefusedAsItsLoginConnectsGoesOnceItWaits(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		var went []string
		n := &world{send: func(msg *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
			went = append(went, msg.Content.Body)
			return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: "s1", SenderID: me.Sender,
				Timestamp: deriveEventTime(9)}}, nil
		}}
		var b *bridged
		var connect sync.Once
		n.refused = func() {
			connect.Do(func() {
				n.offline.Store(false)
				connected := status.BridgeState{StateEvent: status.StateConnected}.Fill(b.login)
				if err := b.bridge.Matrix.SendBridgeStatus(t.Context(), &connected); err != nil {
					t.Error(err)
				}
			})
		}
		b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), n)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(b.bridge.Stop)
		if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
			t.Fatal(err)
		}
		n.offline.Store(true)
		if err := b.sendFromApp(t.Context(), dm, 9, "hello"); err != nil {
			t.Fatal(err)
		}
		// The wake's send goes in its turn at the door, sendGap after the refused one.
		time.Sleep(sendGap)
		synctest.Wait()
		got, err := b.readChatRows(t.Context(), dm)
		if err != nil {
			t.Fatal(err)
		}
		want := []coredb.Message{expectReadRow("m1", 1, "hi"), expectSentRow("s1", 9, "hello")}
		if !reflect.DeepEqual(got.parts, want) || !reflect.DeepEqual(went, []string{"hello"}) {
			t.Errorf("parts %+v and the network had %q; want %+v and hello", got.parts, went, want)
		}
	})
}

// startCounting starts a bridge of n, whose network takes each message the user sends from this device as s1, s2 and
// so on, appending its body to went, and has the network send the user's chat its first message.
func startCounting(t *testing.T, n *world, went *[]string) *bridged {
	n.send = func(msg *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
		*went = append(*went, msg.Content.Body)
		return &bridgev2.MatrixMessageResponse{DB: &database.Message{
			ID: networkid.MessageID(fmt.Sprintf("s%d", len(*went))), SenderID: me.Sender, Timestamp: deriveEventTime(9),
		}}, nil
	}
	b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), n)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
		t.Fatal(err)
	}
	return b
}

// reportState has the login report a state, as bridgev2 delivers one, with the error code given, or "" for none.
func (b *bridged) reportState(t *testing.T, state status.BridgeStateEvent, code status.BridgeStateErrorCode) {
	reported := status.BridgeState{StateEvent: state, Error: code}.Fill(b.login)
	if err := b.bridge.Matrix.SendBridgeStatus(t.Context(), &reported); err != nil {
		t.Fatal(err)
	}
}

// A Connected that bridgev2 delivers after the lifecycle disconnected the login lets no send go to the disconnected
// client: bridgev2 delivers a state after the call that sent it, and retries one this side failed to write. The send
// waits until the lifecycle connects the login again and it reports itself connected, then goes once.
func TestAConnectedDeliveredAfterTheLifecycleDisconnectsLetsNoSendGo(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		var went []string
		b := startCounting(t, &world{}, &went)
		b.matrix.HoldOutbox(b.login.ID)
		b.reportState(t, status.StateConnected, "")
		if IsLoginConnected(b.login) {
			t.Error("a late Connected report made the parked login appear connected")
		}
		if err := b.sendFromApp(t.Context(), dm, 9, "hello"); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		waits := []coredb.Message{expectReadRow("m1", 1, "hi"), expectWaitingRow(9, "hello")}
		got, err := b.readChatRows(t.Context(), dm)
		if err != nil || !reflect.DeepEqual(got.parts, waits) || len(went) != 0 {
			t.Errorf("disconnected: parts %+v, %v and the network had %q; want %+v and nothing", got.parts, err, went,
				waits)
		}

		b.matrix.ReleaseOutbox(b.login.ID)
		b.reportState(t, status.StateConnected, "")
		if !IsLoginConnected(b.login) {
			t.Error("the login still appears disconnected after reconnecting")
		}
		// The send goes in its turn at the door, sendGap after the last.
		time.Sleep(sendGap)
		synctest.Wait()
		want := []coredb.Message{expectReadRow("m1", 1, "hi"), expectSentRow("s1", 9, "hello")}
		if got, err = b.readChatRows(t.Context(), dm); err != nil || !reflect.DeepEqual(got.parts, want) ||
			!reflect.DeepEqual(went, []string{"hello"}) {
			t.Errorf("connected: parts %+v, %v and the network had %q; want %+v and hello", got.parts, err, went, want)
		}
	})
}

// A login whose client reports its live connection as another state, one the network names (LiveState), keeps its
// sends going, as mautrix-whatsapp reports a connection whose phone has long been unseen; the same state with another
// error holds them.
func TestASendOfALoginInAStateTheNetworkCallsLiveGoes(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		const phoneAway status.BridgeStateErrorCode = "phone-away"
		var went []string
		b := startCounting(t, &world{live: func(state status.BridgeState) bool { return state.Error == phoneAway }},
			&went)
		b.reportState(t, status.StateTransientDisconnect, phoneAway)
		if !IsLoginConnected(b.login) {
			t.Error("the login appears disconnected in a state the network calls live")
		}
		if err := b.sendFromApp(t.Context(), dm, 9, "hello"); err != nil {
			t.Fatal(err)
		}
		b.reportState(t, status.StateTransientDisconnect, "")
		if IsLoginConnected(b.login) {
			t.Error("the login appears connected after a transient disconnect")
		}
		if err := b.sendFromApp(t.Context(), dm, 10, "bye"); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		want := []coredb.Message{expectReadRow("m1", 1, "hi"), expectSentRow("s1", 9, "hello"),
			expectWaitingRow(10, "bye")}
		got, err := b.readChatRows(t.Context(), dm)
		if err != nil || !reflect.DeepEqual(got.parts, want) || !reflect.DeepEqual(went, []string{"hello"}) {
			t.Errorf("parts %+v, %v and the network had %q; want %+v and hello", got.parts, err, went, want)
		}
	})
}

// A file the user sends from this device reaches the network's connector as a Matrix client sends one: of its kind,
// its body the caption or, with none, the file's name, with the file's name, type, size and pixels; and the connector
// reads the file from this device through its content URI. The send's row holds the caption as its text and the media
// as the connector's own media rows do, and ends sent.
func TestAFileSendReachesTheNetworkWithTheFileOnThisDevice(t *testing.T) {
	t.Parallel()
	for name, caption := range map[string]string{"with a caption": "look", "with no caption": ""} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			media := t.TempDir()
			var got *event.MessageEventContent
			var read []byte
			var b *bridged
			// A network that takes JPEG photos with captions.
			photos := event.RoomFeatures{File: event.FileFeatureMap{event.MsgImage: {
				MimeTypes: map[string]event.CapabilitySupportLevel{"image/jpeg": event.CapLevelFullySupported},
				Caption:   event.CapLevelFullySupported,
			}}}
			n := &world{features: photos, media: media, send: func(msg *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse,
				error,
			) {
				got = msg.Content
				var err error
				read, err = b.bridge.Bot.DownloadMedia(t.Context(), msg.Content.URL, msg.Content.File)
				if err != nil {
					return nil, err
				}
				return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: "s1", SenderID: me.Sender,
					Timestamp: deriveEventTime(9)}}, nil
			}}
			var err error
			if b, err = start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), n); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			// Staged once the bridge has started, as the app stages a file to send it.
			if err := os.WriteFile(filepath.Join(media, "photo.jpg"), []byte(sink.Sentinel), 0o600); err != nil {
				t.Fatal(err)
			}
			if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
				t.Fatal(err)
			}
			rows, err := b.readChatRows(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := b.matrix.SendViaOutbox(t.Context(), rows.chat.ID, OutboxText{Body: caption, At: deriveEventTime(9),
				File: &OutboxFile{
					Kind: event.MsgImage, Staged: "photo.jpg", Name: "photo.jpg", Mime: "image/jpeg", Width: 640, Height: 480,
				}}); err != nil {
				t.Fatal(err)
			}
			wantBody := caption
			if caption == "" {
				wantBody = "photo.jpg"
			}
			if got == nil || got.MsgType != event.MsgImage || got.Body != wantBody || got.FileName != "photo.jpg" ||
				got.Info == nil || got.Info.MimeType != "image/jpeg" || got.Info.Size != len(sink.Sentinel) ||
				got.Info.Width != 640 || got.Info.Height != 480 {
				t.Errorf("the connector got %+v; want an image %q of photo.jpg, its type, size and pixels", got, wantBody)
			}
			if !bytes.Equal(read, []byte(sink.Sentinel)) {
				t.Errorf("the connector read %d bytes of the file; want the %d on this device", len(read),
					len(sink.Sentinel))
			}
			if rows, err = b.readChatRows(t.Context(), dm); err != nil {
				t.Fatal(err)
			}
			last := rows.parts[len(rows.parts)-1]
			if last.Text != caption || last.MediaJson == "" || last.Status != corev1.MessageStatus_MESSAGE_STATUS_SENT {
				t.Errorf("the send's row is %q with media %q, %s; want %q with its media, sent", last.Text,
					last.MediaJson, last.Status, caption)
			}
		})
	}
}

// The outbox sends only a regular file in its media directory, by its name there: a path out of the directory, a
// symlink, a device and a pipe are each refused when the user sends it, and when the network's connector reads it, at
// once, so none reads another file of the device or a read that never ends.
func TestTheOutboxSendsOnlyARegularFileInItsMediaDirectory(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		staged string
		make   func(dir string) error
	}{
		"a path out of the directory": {staged: "../core.sqlite", make: func(dir string) error {
			return os.WriteFile(filepath.Join(dir, "..", "core.sqlite"), []byte(sink.Sentinel), 0o600)
		}},
		"a device": {staged: "/dev/zero"},
		"a symlink": {staged: "photo.jpg", make: func(dir string) error {
			return os.Symlink("/dev/zero", filepath.Join(dir, "photo.jpg"))
		}},
		"a pipe": {staged: "photo.jpg", make: func(dir string) error {
			return syscall.Mkfifo(filepath.Join(dir, "photo.jpg"), 0o600)
		}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			media := filepath.Join(t.TempDir(), "media")
			if err := os.Mkdir(media, 0o700); err != nil {
				t.Fatal(err)
			}
			b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{media: media})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if tc.make != nil {
				if err := tc.make(media); err != nil {
					t.Fatal(err)
				}
			}
			if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
				t.Fatal(err)
			}
			rows, err := b.readChatRows(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := b.matrix.SendViaOutbox(t.Context(), rows.chat.ID, OutboxText{At: deriveEventTime(9),
				File: &OutboxFile{Kind: event.MsgImage, Staged: tc.staged, Name: "photo.jpg", Mime: "image/jpeg"}}); err == nil {
				t.Error("the send of it was taken")
			}
			// The error quotes nothing of the file, its name included.
			if data, err := b.bridge.Bot.DownloadMedia(t.Context(), formatFileURI(tc.staged), nil); err == nil ||
				err.Error() != sensitive.Redacted {
				t.Errorf("the connector read %d bytes of it, %v; want %q", len(data), err, sensitive.Redacted)
			}
		})
	}
}

// Once a file send leaves the outbox, the network having taken or refused it, its staged file is deleted and its
// row's media names no file: the row keeps the media's kind, name and size, and its URL is gone.
func TestAFileSendLeavingTheOutboxDeletesItsStagedFile(t *testing.T) {
	t.Parallel()
	for name, refused := range map[string]bool{"the network takes it": false, "the network refuses it": true} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			media := t.TempDir()
			photos := event.RoomFeatures{File: event.FileFeatureMap{event.MsgImage: {
				MimeTypes: map[string]event.CapabilitySupportLevel{"image/jpeg": event.CapLevelFullySupported},
			}}}
			n := &world{features: photos, media: media, send: func(*bridgev2.MatrixMessage) (
				*bridgev2.MatrixMessageResponse, error,
			) {
				if refused {
					return nil, errors.New("refused")
				}
				return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: "s1", SenderID: me.Sender,
					Timestamp: deriveEventTime(9)}}, nil
			}}
			b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), n)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			staged := filepath.Join(media, "photo.jpg")
			if err := os.WriteFile(staged, []byte(sink.Sentinel), 0o600); err != nil {
				t.Fatal(err)
			}
			if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
				t.Fatal(err)
			}
			rows, err := b.readChatRows(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := b.matrix.SendViaOutbox(t.Context(), rows.chat.ID, OutboxText{At: deriveEventTime(9),
				File: &OutboxFile{Kind: event.MsgImage, Staged: "photo.jpg", Name: "photo.jpg", Mime: "image/jpeg"}}); err != nil {
				t.Fatal(err)
			}
			if _, err := os.Lstat(staged); !errors.Is(err, fs.ErrNotExist) {
				t.Errorf("the staged file is still there: %v", err)
			}
			if rows, err = b.readChatRows(t.Context(), dm); err != nil {
				t.Fatal(err)
			}
			var kept event.MessageEventContent
			last := rows.parts[len(rows.parts)-1]
			if err := json.Unmarshal([]byte(last.MediaJson), &kept); err != nil || kept.URL != "" ||
				kept.MsgType != event.MsgImage || kept.FileName != "photo.jpg" || kept.Info.Size != len(sink.Sentinel) {
				t.Errorf("the row's media is %q, %v; want the photo's kind, name and size, naming no file",
					last.MediaJson, err)
			}
		})
	}
}

// A send's media the outbox cannot read back from its row fails the send with an error that quotes none of it.
func TestAnUnreadableSendsMediaFailsRedacted(t *testing.T) {
	t.Parallel()
	_, err := buildMessageEvent(1, "$send", rowContent{media: "{" + sink.Sentinel}, OutboxPart{}, deriveEventTime(9))
	if want := "send: " + sensitive.Redacted; err == nil || err.Error() != want {
		t.Errorf("the send answered %v; want %q", err, want)
	}
}

// A send takes its chat's draft away in the one transaction that writes and claims its pending row, so neither stands
// without the other. With no trigger the send commits: its row stands and the draft is gone. A trigger that aborts
// the draft's delete fails the send with no row written, which a delete in a later write would leave standing; one
// that aborts the row's insert fails it with the draft still held, which a delete in an earlier write would have
// taken. The triggers go in through a second connection to the file, as nothing the core runs writes one.
func TestASendTakesItsChatsDraftInTheWriteThatMakesItsRow(t *testing.T) {
	t.Parallel()
	const refuseWrite = "BEGIN SELECT RAISE(ABORT, 'refused'); END"
	for name, trigger := range map[string]string{
		"nothing refused":          "",
		"the draft's delete fails": "CREATE TRIGGER refuse BEFORE DELETE ON draft " + refuseWrite,
		"the row's insert fails":   "CREATE TRIGGER refuse BEFORE INSERT ON message " + refuseWrite,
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
			send := func(*bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
				return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: "s1", SenderID: me.Sender,
					Timestamp: deriveEventTime(9)}}, nil
			}
			b, err := start(t.Context(), s, network.Database.Open(t), &world{send: send})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
				t.Fatal(err)
			}
			key := canon.FormatChatKey(testNetwork, string(login), string(dm.ID))
			if kept, err := s.SetDraft(t.Context(), &corev1.SetDraftRequest{ChatKey: key, Text: sink.Sentinel,
				Revision: 1}); err != nil || !kept {
				t.Fatalf("the draft was kept %t (%v), want it kept", kept, err)
			}
			if trigger != "" {
				// A second connection plants the trigger, as nothing the core runs writes one; it waits out the writer.
				raw, err := sql.Open("sqlite3", "file:"+path+"?_busy_timeout=5000")
				if err != nil {
					t.Fatal(err)
				}
				_, err = raw.ExecContext(t.Context(), trigger)
				if err := errors.Join(err, raw.Close()); err != nil {
					t.Fatal(err)
				}
			}
			sendErr := b.sendFromApp(t.Context(), dm, 9, "sent")
			got, err := b.readChatRows(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			var drafts []coredb.ListDraftRow
			if err := s.Read(t.Context(), func(q *coredb.Queries) (err error) {
				drafts, err = q.ListDraft(t.Context(), key)
				return err
			}); err != nil || len(drafts) != 1 {
				t.Fatalf("the chat shows %d drafts (%v), want its one row", len(drafts), err)
			}
			committed := trigger == ""
			if (sendErr == nil) != committed || (len(got.parts) == 2) != committed ||
				(drafts[0].Text == "") != committed {
				t.Errorf("the send succeeded %t, wrote its row %t and took the draft %t; want each %t", sendErr == nil,
					len(got.parts) == 2, drafts[0].Text == "", committed)
			}
		})
	}
}
