package store

import (
	"context"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
)

// ReadOutboxStatuses is the pair of statuses of a send the outbox still owns (RFC §8.4, pending sends): on its way, and
// waiting for the network. MarkPartSent and FailPart bind both (status IN (@pending, @waiting)), so a part leaves them
// once.
func ReadOutboxStatuses() (pending, waiting corev1.MessageStatus) {
	return corev1.MessageStatus_MESSAGE_STATUS_PENDING, corev1.MessageStatus_MESSAGE_STATUS_WAITING_NETWORK
}

// IsInOutbox reports whether a send in status is one the outbox still owns (ReadOutboxStatuses).
func IsInOutbox(status corev1.MessageStatus) bool {
	pending, waiting := ReadOutboxStatuses()
	return status == pending || status == waiting
}

// reconcileOutbox marks unknown each send the outbox still claimed as the file opened (RFC §5.6): its dispatch had
// begun, and the process died before the network's answer was written, so whether the network has it is unknown. It
// lets each go, since no dispatch of the last process can answer this one, and its row names its staged file no more;
// the bridge deletes the file as it starts. A send waiting for its account to connect was never dispatched, so it
// stays, and goes once its account connects.
func (s *Store) reconcileOutbox(ctx context.Context) error {
	return s.Write(ctx, func(q *coredb.Queries) error {
		pending, waiting := ReadOutboxStatuses()
		if err := q.MarkInterruptedSends(ctx, coredb.MarkInterruptedSendsParams{
			Unknown: corev1.MessageStatus_MESSAGE_STATUS_UNKNOWN, Pending: pending}); err != nil {
			return err
		}
		if err := q.UnnameInterruptedSends(ctx, waiting); err != nil {
			return err
		}
		return q.ReleaseInterruptedSends(ctx, waiting)
	})
}
