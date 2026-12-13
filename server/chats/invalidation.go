package chats

import (
	"context"
	"database/sql"
	"errors"

	"telephone.computer/server/suggest"
)

// runInvalidation runs change, a tenant change touching what inv names, between suggest.BeginInvalidation, committed in
// control.db first, and suggest.FinishInvalidation, deferred from the moment the begin commits, so that a panic, a
// cancelled call and a failed change all reach it, once (RFC §7.6). A begin that fails runs neither. removal is what
// change does to the content inv guards: an edit or a delete's finish checkpoints control.db before the call answers
// (security condition 1), and a delete's rings the members of each Space it deleted rows from. An inv that touches
// nothing runs change alone.
func (s *Service) runInvalidation(ctx context.Context, inv suggest.Invalidation, removal suggest.Removal,
	change func() error,
) (
	err error,
) {
	if inv.IsEmpty() {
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
		_, finished := suggest.FinishInvalidation(ctx, s.control, begun, removal)
		err = errors.Join(err, finished)
	}()
	return change()
}
