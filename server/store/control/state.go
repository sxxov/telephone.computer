package control

import (
	"context"
	"time"

	"telephone.computer/server/push"
	controldb "telephone.computer/server/store/control/gen"
)

// BumpState moves user's state version to now through q, in the transaction that changed what GetState answers them,
// and rings each of their registered devices for the server's changes in it (push.RingUser, RFC §7.8), so a restart
// loses neither. It is the state-version rule's one caller: it gives BumpStateVersion now in Unix microseconds, and the
// query moves the version there, or one past the version before should that be later.
func BumpState(ctx context.Context, q *controldb.Queries, user string, now time.Time) error {
	if err := q.BumpStateVersion(ctx, controldb.BumpStateVersionParams{UserID: user, Now: now.UnixMicro()}); err != nil {
		return err
	}
	return push.RingUser(ctx, q, user, now)
}
