package store

import (
	"context"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
)

// InFlight is the pair of statuses of a send the outbox still owns (RFC §8.4, pending sends): on its way, and waiting
// for the network. SentPart and FailPart bind both (status IN (@pending, @waiting)), so a part leaves them once.
func InFlight() (pending, waiting corev1.MessageStatus) {
	return corev1.MessageStatus_MESSAGE_STATUS_PENDING, corev1.MessageStatus_MESSAGE_STATUS_WAITING_NETWORK
}

// IsInFlight reports whether a send in status is one the outbox still owns (InFlight).
func IsInFlight(status corev1.MessageStatus) bool {
	pending, waiting := InFlight()
	return status == pending || status == waiting
}

// reconcileSends marks unknown each send the outbox still claimed as the file opened (RFC §5.6): its dispatch had
// begun, and the process died before the network's answer was written, so whether the network has it is unknown. It
// lets each go, since no dispatch of the last process can answer this one, and its row names its staged file no more;
// the bridge deletes the file as it starts. A send waiting for its login to connect was never dispatched, so it stays,
// and goes once its login connects.
func (s *Store) reconcileSends(ctx context.Context) error {
	return s.Write(ctx, func(q *coredb.Queries) error {
		pending, waiting := InFlight()
		if err := q.InterruptedSends(ctx, coredb.InterruptedSendsParams{
			Unknown: corev1.MessageStatus_MESSAGE_STATUS_UNKNOWN, Pending: pending}); err != nil {
			return err
		}
		if err := q.UnnameInterruptedSends(ctx, waiting); err != nil {
			return err
		}
		return q.ReleaseInterruptedSends(ctx, waiting)
	})
}
