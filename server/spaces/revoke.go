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
// again. When the truncation fails, checkpointRevoke runs it once more.
func (s *Service) writeRevoke(ctx context.Context, fn func(*sql.Tx) error) error {
	err := s.control.Erase(ctx, fn)
	if !errors.Is(err, database.ErrNotTruncated) {
		return err
	}
	return s.checkpointRevoke(ctx)
}

// checkpointRevoke truncates control.db's WAL for a call that took sharing away: after its own truncation failed, or
// for its retry, which authz refuses as the change left it (one who left is no member, a Space deleted is gone), so
// its transaction commits nothing and truncates nothing. If it fails, the change stands, the call logs NotScrubbed
// with the error's class alone, and answers Unavailable.
func (s *Service) checkpointRevoke(ctx context.Context) error {
	err := s.control.Checkpoint(ctx)
	switch {
	case err == nil:
		return nil
	case ctx.Err() != nil:
		return ctx.Err()
	}
	s.logger.ErrorContext(ctx, store.NotScrubbed, logging.Attr.LogErrClass(err))
	return connect.NewError(connect.CodeUnavailable, store.ErrNotScrubbed)
}

// revokeOptions deletes, in tx, the rows of g's Space whose options came from a chat of owner's the Space no longer
// shares, once the change that took it away has been written, and rings every member's devices, so each phone asks
// again for the options it holds, whether or not the server still held their row.
func revokeOptions(ctx context.Context, tx *sql.Tx, g authz.Grant, owner string) error {
	if err := suggest.ForgetUnshared(ctx, tx, g.Space(), owner); err != nil {
		return err
	}
	return authz.RingMembers(ctx, tx, g.Space(), g.At())
}
