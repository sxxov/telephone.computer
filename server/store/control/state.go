package control

import (
	"context"
	"time"

	controldb "telephone.computer/server/store/control/gen"
)

// BumpState moves user's state version to now through q, in the transaction that changed what GetState answers them.
// It is the state-version rule's one caller: it gives BumpStateVersion now in Unix microseconds, and the query moves
// the version there, or one past the version before should that be later.
func BumpState(ctx context.Context, q *controldb.Queries, user string, now time.Time) error {
	return q.BumpStateVersion(ctx, controldb.BumpStateVersionParams{UserID: user, Now: now.UnixMicro()})
}
