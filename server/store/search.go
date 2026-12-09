package store

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"log/slog"

	"modernc.org/sqlite"

	tenantdb "telephone.computer/server/store/tenant/gen"
	"telephone.computer/shared/database"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/tokenizer"
	"telephone.computer/shared/tokenizer/rebuild"
	rebuilddb "telephone.computer/shared/tokenizer/rebuild/gen"
)

// buildSearchTextDriver pins the original SQL function to migration 0004's encoding so replay builds the same postings.
func buildSearchTextDriver(indexAs func(format int64, text string) (string, error)) *sqlite.Driver {
	d := &sqlite.Driver{}
	d.MustRegisterDeterministicScalarFunction("searchtext_index", 1,
		func(_ *sqlite.FunctionContext, args []driver.Value) (driver.Value, error) {
			text, ok := args[0].(string)
			if !ok {
				return nil, fmt.Errorf("searchtext_index takes text, not %T", args[0])
			}
			return tokenizer.IndexText7(text), nil
		})
	d.MustRegisterDeterministicScalarFunction("searchtext_index_as", 2,
		func(_ *sqlite.FunctionContext, args []driver.Value) (driver.Value, error) {
			format, isFormat := args[0].(int64)
			text, isText := args[1].(string)
			if !isFormat || !isText {
				return nil, fmt.Errorf("searchtext_index_as takes a format and text, not %T and %T", args[0], args[1])
			}
			return indexAs(format, text)
		})
	return d
}

// isSearchRebuildOpen reports whether the tenant file f has a search rebuild's range open, for the boot to list it.
func isSearchRebuildOpen(ctx context.Context, f *database.File) (open bool, err error) {
	err = f.Read(ctx, func(tx *sql.Tx) error {
		state, err := rebuilddb.New(tx).SearchRebuildProgress(ctx)
		open = tokenizer.IsRebuildRangeOpen(state.Cursor, state.HighWater)
		return err
	})
	return open, err
}

// memorySearchIndex is memory_fts, which keeps its own copy of what it indexed: a row's postings are deleted by rowid,
// whichever format wrote them.
type memorySearchIndex struct{ q *tenantdb.Queries }

func openMemorySearchIndex(tx *sql.Tx) rebuild.Index { return memorySearchIndex{tenantdb.New(tx)} }

func (m memorySearchIndex) ListRows(ctx context.Context, cursor, highWater, limit int64) ([]int64, error) {
	return m.q.SearchRebuildRows(ctx, tenantdb.SearchRebuildRowsParams{
		Cursor: cursor, HighWater: highWater, BatchSize: limit,
	})
}

func (m memorySearchIndex) ReplacePostings(ctx context.Context, _, target, cursor, through int64) error {
	if err := m.q.DeleteSearchPostings(ctx, tenantdb.DeleteSearchPostingsParams{
		Cursor: cursor, Through: through,
	}); err != nil {
		return err
	}
	return m.q.InsertSearchPostings(ctx, tenantdb.InsertSearchPostingsParams{
		Format: target, Cursor: cursor, Through: through,
	})
}

// RebuildSearch runs the search rebuild of each of users' tenant files (Data's Rebuilding) to its end, one file after
// another, until ctx ends: a restart resumes each from its file's cursor. It takes the file from tenants for one step
// at a time, so an erasure's Tenants.Close waits for one step at most, and passes over a file closed for its erasure.
// A file whose step fails is left for the next boot.
func RebuildSearch(ctx context.Context, tenants *Tenants, users []string, logger *slog.Logger) {
	for _, user := range users {
		err := rebuild.RunPaced(ctx, func(ctx context.Context) (bool, error) {
			return rebuildTenantSearchStep(ctx, tenants, user)
		})
		if ctx.Err() != nil {
			return
		}
		if err != nil {
			logger.ErrorContext(ctx, "a memory search rebuild stopped", logging.Attr.LogErrClass(err))
		}
	}
}

func rebuildTenantSearchStep(ctx context.Context, tenants *Tenants, user string) (done bool, err error) {
	f, release, err := tenants.Open(ctx, user)
	if errors.Is(err, ErrClosed) {
		return true, nil
	}
	if err != nil {
		return false, err
	}
	done, err = rebuild.RunStep(ctx, f, openMemorySearchIndex)
	return done, errors.Join(err, release())
}
