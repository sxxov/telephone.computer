package store

import (
	"context"
	"database/sql"

	coredb "telephone.computer/core/store/gen"
)

// searchRebuildBatch bounds message rows per writer transaction, leaving the writer free between steps.
const searchRebuildBatch = 128

// RebuildStep converts a bounded range, returning whether all requested formats are complete.
// The index and its cursor commit together, without waking observers because search answers stay the same.
func (s *Store) RebuildStep(ctx context.Context) (done bool, err error) {
	err = s.file.WriteQuiet(ctx, func(tx *sql.Tx) error {
		q := coredb.New(tx)
		state, err := q.SearchRebuildProgress(ctx)
		if err != nil {
			return err
		}
		if state.Cursor == state.HighWater {
			done = true
			return nil
		}
		rows, err := q.SearchRebuildRows(ctx, coredb.SearchRebuildRowsParams{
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
			if err := q.DeleteSearchPostings(ctx, coredb.DeleteSearchPostingsParams{
				Format: state.Source, Cursor: state.Cursor, Through: cursor,
			}); err != nil {
				return err
			}
			if err := q.InsertSearchPostings(ctx, coredb.InsertSearchPostingsParams{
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
