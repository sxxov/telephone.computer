package store

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"time"

	tenantdb "telephone.computer/server/store/tenant/gen"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sqltx"
)

// searchRebuildBatch bounds the memories one step re-indexes, so the tenant file's writer is free between steps.
const searchRebuildBatch = 128

// searchRebuildPause paces the rebuild beside the windows and erasures that write the same tenant files.
const searchRebuildPause = 100 * time.Millisecond

// searchRebuildOpen reports whether the tenant file f has a search rebuild's range open.
func searchRebuildOpen(ctx context.Context, f *sqltx.File) (open bool, err error) {
	err = f.Read(ctx, func(tx *sql.Tx) error {
		state, err := tenantdb.New(tx).SearchRebuildProgress(ctx)
		open = state.Cursor < state.HighWater
		return err
	})
	return open, err
}

// RebuildSearchStep re-indexes up to searchRebuildBatch memories of the tenant file f's open range in the format the
// rebuild targets, returning whether every format asked for is complete. memory_fts and the cursor commit together, so
// a step a kill cuts short leaves the last committed cursor, from which the next resumes. No step runs at open (the
// migration that changes the format only opens the range), so a large file's boot does no re-indexing.
func RebuildSearchStep(ctx context.Context, f *sqltx.File) (done bool, err error) {
	err = f.WriteQuiet(ctx, func(tx *sql.Tx) error {
		q := tenantdb.New(tx)
		state, err := q.SearchRebuildProgress(ctx)
		if err != nil {
			return err
		}
		if state.Cursor == state.HighWater {
			done = true
			return nil
		}
		rows, err := q.SearchRebuildRows(ctx, tenantdb.SearchRebuildRowsParams{
			Cursor: state.Cursor, HighWater: state.HighWater, BatchSize: searchRebuildBatch,
		})
		if err != nil {
			return err
		}
		cursor := state.HighWater
		if len(rows) == searchRebuildBatch {
			cursor = rows[len(rows)-1]
		}
		if len(rows) != 0 {
			if err := q.DeleteSearchPostings(ctx, tenantdb.DeleteSearchPostingsParams{
				Cursor: state.Cursor, Through: cursor,
			}); err != nil {
				return err
			}
			if err := q.InsertSearchPostings(ctx, tenantdb.InsertSearchPostingsParams{
				Format: state.Target, Cursor: state.Cursor, Through: cursor,
			}); err != nil {
				return err
			}
		}
		if err := q.AdvanceSearchRebuild(ctx, cursor); err != nil {
			return err
		}
		done = cursor == state.HighWater && state.Target == state.Desired
		return nil
	})
	return done && err == nil, err
}

// OpenTenantFile is how RebuildSearch takes a user's tenant file: Tenants.Open, whose release lets it go.
type OpenTenantFile func(ctx context.Context, user string) (*sqltx.File, func() error, error)

// RebuildSearch runs the search rebuild of each of users' tenant files (Data's Rebuilding) to its end, one file after
// another, until ctx ends: a restart resumes each from its file's cursor. It takes the file for one step at a time, so
// an erasure's Tenants.Close waits for one step at most, and skips a file closed for its erasure. A step that fails
// leaves its file for the next boot.
func RebuildSearch(ctx context.Context, open OpenTenantFile, users []string, logger *slog.Logger) {
	for _, user := range users {
		if err := rebuildSearch(ctx, open, user); err != nil && ctx.Err() == nil {
			logger.ErrorContext(ctx, "a memory search rebuild stopped", logging.Attr.ErrClass(err))
		}
		if ctx.Err() != nil {
			return
		}
	}
}

func rebuildSearch(ctx context.Context, open OpenTenantFile, user string) error {
	for {
		f, release, err := open(ctx, user)
		if errors.Is(err, ErrClosed) {
			return nil
		}
		if err != nil {
			return err
		}
		done, err := RebuildSearchStep(ctx, f)
		if err := errors.Join(err, release()); err != nil || done {
			return err
		}
		pause := time.NewTimer(searchRebuildPause)
		select {
		case <-ctx.Done():
			pause.Stop()
			return ctx.Err()
		case <-pause.C:
		}
	}
}
