package bridge

import (
	"database/sql"
	"errors"
	"reflect"
	"strings"
	"testing"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/status"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/network"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/harness/sink"
)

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
			b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), n)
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
			b.reportState(t, status.StateConnected, "")
			if err := b.matrix.ReadViaOutbox(t.Context(), before.chat.ID, string(tc.upTo), "", deriveEventTime(3)); err != nil {
				t.Fatal(err)
			}
			// The read is handed over off the call, by a worker the bridge's wait covers.
			b.matrix.workers.running.Wait()
			if _, err := b.readChatRead(t, before.chat.ID); !errors.Is(err, sql.ErrNoRows) {
				t.Errorf("the chat's read command is %v once the network took it, want it gone", err)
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

// A read bridgev2 fails on stays the chat's read command for the next wake, and the call that made it succeeds: the chat
// is read on this phone whatever the network does, and bridgev2's error, which can quote the network's ids, is only
// logged by class.
func TestAReadBridgev2FailsOnStaysForTheNextWake(t *testing.T) {
	t.Parallel()
	s, upstream := coreSQLite.Open(t), network.Database.Open(t)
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
	b.reportState(t, status.StateConnected, "")
	if err := b.matrix.ReadViaOutbox(t.Context(), chat, sink.Sentinel, "", deriveEventTime(1)); err != nil {
		t.Fatalf("Read returned %v, want the read made on this phone to succeed", err)
	}
	b.matrix.workers.running.Wait()
	if logged := b.errors.String(); logged == "" || strings.Contains(logged, sink.Sentinel) {
		t.Errorf("the failed hand-over logged %q, want a line with none of the read's text", logged)
	}
	if _, err := b.readChatRead(t, chat); err != nil {
		t.Errorf("the chat's read command is %v, want it kept for the next wake", err)
	}
}

// A read up to a row the network does not hold reads the chat on this phone and tells the network of the newest
// message the chat received that it holds, or nothing where the chat received none.
func TestAReadUpToARowTheNetworkDoesNotHoldReachesTheNewestReceivedMessage(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		received []string
		want     []networkid.MessageID
	}{
		"a chat that received messages": {received: []string{"m1", "m2"}, want: []networkid.MessageID{"m2"}},
		"a chat that received none":     {},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			dmType := database.RoomTypeDM
			n := &world{info: bridgev2.ChatInfo{Type: &dmType}}
			b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), n)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			// The user's own message from another device opens the chat, and the read goes up to none the network holds.
			if err := b.send(makeMessage(dm, "own", me, 1, makeText("hi"))); err != nil {
				t.Fatal(err)
			}
			for i, id := range tc.received {
				if err := b.send(makeMessage(dm, networkid.MessageID(id), alice, i+2, makeText("a"))); err != nil {
					t.Fatal(err)
				}
			}
			before, err := b.readChatRows(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			b.reportState(t, status.StateConnected, "")
			if err := b.matrix.ReadViaOutbox(t.Context(), before.chat.ID, "", "", deriveEventTime(10)); err != nil {
				t.Fatal(err)
			}
			b.matrix.workers.running.Wait()
			got, err := b.readChatRows(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			if got.chat.Unread != 0 || !reflect.DeepEqual(n.read, tc.want) {
				t.Errorf("%d unread, the network told of reads up to %v; want the chat read here and %v told", got.chat.Unread,
					n.read, tc.want)
			}
		})
	}
}

// A login the lifecycle disconnects while its read is being handed over has not taken the read, though bridgev2 answers
// Success: the read stays the chat's command, and the connection that follows sends it again, once.
func TestAReadHandedOverAsTheLoginIsParkedGoesAgainAtTheNextConnection(t *testing.T) {
	t.Parallel()
	dmType := database.RoomTypeDM
	n := &world{info: bridgev2.ChatInfo{Type: &dmType}}
	b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), n)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("a"))); err != nil {
		t.Fatal(err)
	}
	before, err := b.readChatRows(t.Context(), dm)
	if err != nil {
		t.Fatal(err)
	}
	b.reportState(t, status.StateConnected, "")
	n.reading = func() { b.matrix.HoldOutbox(login) }
	if err := b.matrix.ReadViaOutbox(t.Context(), before.chat.ID, "m1", "", deriveEventTime(3)); err != nil {
		t.Fatal(err)
	}
	b.matrix.workers.running.Wait()
	if _, err := b.readChatRead(t, before.chat.ID); err != nil {
		t.Fatalf("the chat's read command is %v after a hand-over the login was parked in, want it kept", err)
	}

	n.reading = nil
	b.matrix.ReleaseOutbox(login)
	b.reportState(t, status.StateConnected, "")
	b.matrix.workers.running.Wait()
	if _, err := b.readChatRead(t, before.chat.ID); !errors.Is(err, sql.ErrNoRows) || len(n.read) != 2 {
		t.Errorf("after the next connection the command is %v and the network was told %d times, want it gone and told a second time",
			err, len(n.read))
	}
}

// readChatRead returns the event of the read command the outbox holds for chat, or sql.ErrNoRows.
func (b *bridged) readChatRead(t *testing.T, chat int64) (string, error) {
	var event string
	err := b.store.Read(t.Context(), func(q *coredb.Queries) (err error) {
		event, err = q.FindChatRead(t.Context(), coredb.FindChatReadParams{ChatID: chat,
			Read: corev1.CommandKind_COMMAND_KIND_READ})
		return err
	})
	return event, err
}
