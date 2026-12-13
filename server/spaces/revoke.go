package spaces

import (
	"context"
	"database/sql"
	"errors"

	"connectrpc.com/connect"

	"telephone.computer/server/authz"
	"telephone.computer/server/store"
	"telephone.computer/server/suggest"
	"telephone.computer/shared/database"
	"telephone.computer/shared/logging"
)

// writeRevoke runs fn in one write transaction of control.db for a call that takes sharing away, then truncates the WAL
// (database's Erase), since fn may delete a Space's reply options, which echo other members' memories (security
// condition 1): no frame of a deleted row stays on disk once the call answers. A retry that changes nothing truncates
// again. When the truncation fails, it alone runs once more; if that fails too, the change stands, the call logs
// NotScrubbed with the error's class alone, and answers Unavailable.
func (s *Service) writeRevoke(ctx context.Context, fn func(*sql.Tx) error) error {
	err := s.control.Erase(ctx, fn)
	if errors.Is(err, database.ErrNotTruncated) && s.control.Checkpoint(ctx) == nil {
		return nil
	}
	if !errors.Is(err, database.ErrNotTruncated) || ctx.Err() != nil {
		return err
	}
	s.logger.ErrorContext(ctx, store.NotScrubbed, logging.Attr.LogErrClass(err))
	return connect.NewError(connect.CodeUnavailable, store.ErrNotScrubbed)
}

// revokeOptions deletes, in tx, the rows of g's Space whose options came from a chat of owner's the Space no longer
// shares, once the change that took it away has been written, and rings the members' devices if it deleted one.
func revokeOptions(ctx context.Context, tx *sql.Tx, g authz.Grant, owner string) error {
	_, err := suggest.ForgetUnshared(ctx, tx, g.Space(), owner, g.At())
	return err
}
