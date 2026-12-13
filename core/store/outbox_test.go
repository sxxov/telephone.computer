package store

import (
	"context"
	"database/sql"
	"errors"
	"testing"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
)

// A send is in flight while it is pending or waits for the network, and in no other status: those two alone are the
// outbox's.
func TestASendIsInFlightWhilePendingOrWaiting(t *testing.T) {
	t.Parallel()
	for name, n := range corev1.MessageStatus_value {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			status := corev1.MessageStatus(n)
			want := status == corev1.MessageStatus_MESSAGE_STATUS_PENDING ||
				status == corev1.MessageStatus_MESSAGE_STATUS_WAITING_NETWORK
			if got := IsInOutbox(status); got != want {
				t.Errorf("IsInFlight(%s) = %t; want %t", status, got, want)
			}
		})
	}
}

// A reaction, or its taking back, that the last process had handed over with no answer written waits for the next
// wake once the file opens again, in its place among the chat's commands: handing it over again is harmless, so it is
// never left unknown, nor left pending with no worker to answer it.
func TestAReactionLeftOnItsWayWaitsForTheNextWakeOnceTheFileOpens(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	s := coreSQLite.Open(t)
	if err := s.Write(ctx, writeChats(inboxChat{id: "a"})); err != nil {
		t.Fatal(err)
	}
	pending, waiting := ReadOutboxStatuses()
	var chat int64
	if err := s.Write(ctx, func(q *coredb.Queries) error {
		loaded, err := q.LoadChat(ctx, formatInboxKey("a"))
		if err != nil {
			return err
		}
		chat = loaded.ID
		for _, command := range []struct {
			id   string
			kind corev1.CommandKind
		}{{"react", corev1.CommandKind_COMMAND_KIND_REACT}, {"unreact", corev1.CommandKind_COMMAND_KIND_UNREACT}} {
			if err := q.ClaimReaction(ctx, coredb.ClaimReactionParams{CommandID: command.id, ChatID: chat,
				Kind: command.kind, Event: `{"message":"m0","part":"","emoji":"👍","at":1}`, State: pending}); err != nil {
				return err
			}
			if err := q.BeginCommandHandOver(ctx, coredb.BeginCommandHandOverParams{Pending: pending,
				CommandID: command.id, Waiting: waiting}); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if got := readNextChatCommand(ctx, t, s, chat); got != "" {
		t.Fatalf("before the file opens again the chat's next command is %q, want none: both were handed over", got)
	}
	if err := s.ReconcileOutbox(ctx); err != nil {
		t.Fatal(err)
	}
	if got := readNextChatCommand(ctx, t, s, chat); got != "react" {
		t.Errorf("once the file opens again the chat's next command is %q, want the reaction, waiting", got)
	}
}

// readNextChatCommand returns the id of the command a worker of chat would hand over next, or "" for none.
func readNextChatCommand(ctx context.Context, t *testing.T, s *Store, chat int64) string {
	pending, waiting := ReadOutboxStatuses()
	var next string
	if err := s.Read(ctx, func(q *coredb.Queries) error {
		found, err := q.FindNextChatCommand(ctx, coredb.FindNextChatCommandParams{ChatID: chat,
			Read: corev1.CommandKind_COMMAND_KIND_READ, Waiting: waiting, Pending: pending})
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		next = found.CommandID
		return err
	}); err != nil {
		t.Fatal(err)
	}
	return next
}
