package spaces

import (
	"context"
	"database/sql"

	"telephone.computer/server/authz"
	"telephone.computer/server/store"
	"telephone.computer/server/suggest"
)

// writeRevoke runs fn in one write transaction of control.db for a call that takes sharing away, and truncates the WAL
// (store.EraseScrubbed), since fn may delete a Space's reply options, which echo other members' memories (security
// condition 1). A retry that changes nothing truncates again (store.CheckpointScrubbed).
func (s *Service) writeRevoke(ctx context.Context, fn func(*sql.Tx) error) error {
	return store.EraseScrubbed(ctx, s.control, s.logger, fn)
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
