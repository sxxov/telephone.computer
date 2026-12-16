package store

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"

	"connectrpc.com/connect"

	"telephone.computer/shared/database"
	"telephone.computer/shared/logging"
)

// ErrNotScrubbed is why a delete answers Unavailable when the WAL of the file it deleted from, a tenant file or
// control.db, which can hold the deleted rows' earlier frames until it is truncated, was not: the change stands, and a
// retry truncates it again.
var ErrNotScrubbed = errors.New("the server could not yet clear this change from its disk, and the change stands: " +
	"call again")

// NotScrubbed is the log message of a tenant file or control.db whose WAL a delete did not truncate, logged at Error
// with the error's class alone.
const NotScrubbed = "a deleted row's WAL was not truncated"

// EraseScrubbed runs fn, a call's change that deletes content, in one write of f, then truncates the WAL (database's
// Erase), so no frame of a deleted row stays on disk once the call answers. When the truncation fails,
// CheckpointScrubbed runs it once more.
func EraseScrubbed(ctx context.Context, f *database.File, logger *slog.Logger, fn func(*sql.Tx) error) error {
	err := f.Erase(ctx, fn)
	if !errors.Is(err, database.ErrNotTruncated) {
		return err
	}
	return CheckpointScrubbed(ctx, f, logger)
}

// CheckpointScrubbed truncates f's WAL for a call that deleted content: after its own truncation failed, or for its
// retry, which commits nothing and so truncates nothing. If it fails, the change stands, it logs NotScrubbed to logger
// with the error's class alone, and the call answers Unavailable with ErrNotScrubbed; its context's end is its own
// error.
func CheckpointScrubbed(ctx context.Context, f *database.File, logger *slog.Logger) error {
	err := f.Checkpoint(ctx)
	switch {
	case err == nil:
		return nil
	case ctx.Err() != nil:
		return ctx.Err()
	}
	logger.ErrorContext(ctx, NotScrubbed, logging.Attr.LogErrClass(err))
	return connect.NewError(connect.CodeUnavailable, ErrNotScrubbed)
}
