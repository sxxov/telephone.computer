package store

import (
	"context"
	"math"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
)

// ReadOutboxStatuses is the pair of statuses of a send the outbox still owns (RFC §8.4, pending sends): on its way,
// and waiting for the network. MarkPartSent and FailPart bind both (status IN (@pending, @waiting)), so a part leaves
// them once.
func ReadOutboxStatuses() (pending, waiting corev1.MessageStatus) {
	return corev1.MessageStatus_MESSAGE_STATUS_PENDING, corev1.MessageStatus_MESSAGE_STATUS_WAITING_NETWORK
}

// IsInOutbox reports whether a send in status is one the outbox still owns (ReadOutboxStatuses).
func IsInOutbox(status corev1.MessageStatus) bool {
	pending, waiting := ReadOutboxStatuses()
	return status == pending || status == waiting
}

// ReconcileOutbox settles each send the outbox still held as the process starts (RFC §5.6). One whose hand-over had
// begun becomes unknown, since the process died before the network's answer was written: it lets it go, as no
// hand-over of the last process can answer this one, and its row keeps naming its staged file, for the user's Retry.
// One claimed but never handed over waits for its account to connect, as a send that found its account not connected
// does, and goes at the next wake. A reaction, or its taking back, left on its way waits too, as handing it over again
// is harmless (WaitInterruptedReactions), so the user's reaction is never left unknown. Only the process that
// dispatches sends may call it, before any network can answer: a second process over the same file, such as the
// Notification Service Extension's (RFC §5.8), would mark unknown a send the first is still dispatching.
func (s *Store) ReconcileOutbox(ctx context.Context) error {
	return s.Write(ctx, func(q *coredb.Queries) error {
		pending, waiting := ReadOutboxStatuses()
		if err := q.WaitInterruptedReactions(ctx, coredb.WaitInterruptedReactionsParams{Waiting: waiting,
			React: corev1.CommandKind_COMMAND_KIND_REACT, Unreact: corev1.CommandKind_COMMAND_KIND_UNREACT,
			Pending: pending}); err != nil {
			return err
		}
		return settleInterruptedSends(ctx, q, 1, math.MaxInt64)
	})
}

// SettleInterruptedOutboxSend resolves a claimed send whose hand-over ended without a recorded status. The network may
// have taken the send, so it has the same outcome as one interrupted by process death.
func SettleInterruptedOutboxSend(ctx context.Context, q *coredb.Queries, rowid int64) error {
	return settleInterruptedSends(ctx, q, rowid, rowid)
}

func settleInterruptedSends(ctx context.Context, q *coredb.Queries, first, last int64) error {
	pending, waiting := ReadOutboxStatuses()
	if err := q.WaitUnstartedSends(ctx, coredb.WaitUnstartedSendsParams{
		Waiting: waiting, Pending: pending, FirstRow: first, LastRow: last,
	}); err != nil {
		return err
	}
	if err := q.MarkInterruptedSends(ctx, coredb.MarkInterruptedSendsParams{
		Unknown: corev1.MessageStatus_MESSAGE_STATUS_UNKNOWN, Pending: pending, FirstRow: first, LastRow: last,
	}); err != nil {
		return err
	}
	return q.ReleaseInterruptedSends(ctx, coredb.ReleaseInterruptedSendsParams{
		Waiting: waiting, FirstRow: first, LastRow: last,
	})
}
