package chats

import (
	"context"
	"database/sql"
	"errors"

	"telephone.computer/server/suggest"
)

// runInvalidation runs change, a tenant change touching what inv names, between suggest.BeginInvalidation, committed in
// control.db first, and suggest.FinishInvalidation, deferred from the moment the begin commits, so that a panic, a
// cancelled call and a failed change all reach it, once (RFC §7.6). A begin that fails runs neither. erases is whether
// change deletes content under security condition 1, whose finish checkpoints control.db before the call answers. The
// finish's Spaces are slice 7's doorbell's, which does not ring yet. An inv that touches nothing runs change alone.
func (s *Service) runInvalidation(ctx context.Context, inv suggest.Invalidation, erases bool, change func() error) (
	err error,
) {
	if !inv.Memories && len(inv.Messages) == 0 && len(inv.Replies) == 0 {
		return change()
	}
	var begun suggest.InvalidationInFlight
	if err := s.control.Write(ctx, func(tx *sql.Tx) (err error) {
		begun, err = suggest.BeginInvalidation(ctx, tx, inv)
		return err
	}); err != nil {
		return err
	}
	defer func() {
		_, finished := suggest.FinishInvalidation(ctx, s.control, begun, erases)
		err = errors.Join(err, finished)
	}()
	return change()
}
