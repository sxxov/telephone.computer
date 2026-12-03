package bridge

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"reflect"
	"testing"
	"testing/synctest"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"

	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/harness/templates"
)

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
		b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), n)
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
		want := []coredb.Message{expectReceivedRow("m1", 1, "hi"), expectSentRow("s1", 9, "hello"),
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
