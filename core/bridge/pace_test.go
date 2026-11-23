package bridge

import (
	"fmt"
	"reflect"
	"testing"
	"testing/synctest"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"

	"telephone.computer/shared/sqlitetest"
)

// What the user does in a chat reaches the network at a human pace (C130), one thing at a time across every chat: a
// send or reaction goes at once when the door has been quiet for sendGap, and otherwise waits until sendGap after the
// one before it began. A read is no send, and goes at once.
func TestTheOutboxSendsAtAHumanPaceAcrossChats(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		start0 := time.Now()
		var went []time.Duration
		n := &network{send: func(*bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
			went = append(went, time.Since(start0))
			return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: networkid.MessageID(fmt.Sprintf("s%d", len(went))),
				SenderID: me.Sender, Timestamp: at(9)}}, nil
		}}
		b, err := start(t.Context(), coreSQLite.Open(t), sqlitetest.Empty.Open(t), n)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(b.bridge.Stop)
		if err := b.send(sent(dm, "m1", alice, 1, text("hi")), sent(family, "g1", alice, 1, text("hi all"))); err != nil {
			t.Fatal(err)
		}
		if err := b.sendFromApp(t.Context(), dm, 9, "hello"); err != nil {
			t.Fatal(err)
		}
		if err := b.sendFromApp(t.Context(), family, 10, "hello all"); err != nil {
			t.Fatal(err)
		}
		chat, err := b.read(t.Context(), dm)
		if err != nil {
			t.Fatal(err)
		}
		if err := b.matrix.React(t.Context(), chat.chat.ID, Part{Message: "m1"}, "👍", at(11)); err != nil {
			t.Fatal(err)
		}
		reacted := time.Since(start0)
		if err := b.matrix.Read(t.Context(), chat.chat.ID, "m1", "", at(12)); err != nil {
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
