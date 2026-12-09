// Package rebuild re-indexes a store's search index in bounded steps after a change to tokenizer's encoding (proposal
// 0025), for core.sqlite's message_fts and each server tenant file's memory_fts alike. Opening a file never re-indexes
// it: a format migration opens a range of rows to convert, and the steps convert it after the store serves, so a large
// file's startup stays bounded and a kill resumes from the last committed cursor.
package rebuild

import (
	"context"
	"database/sql"
	"time"

	"telephone.computer/shared/database"
	"telephone.computer/shared/tokenizer"
	rebuilddb "telephone.computer/shared/tokenizer/rebuild/gen"
)

// Batch bounds the rows one step converts, so the file's writer is free between steps for the writes users wait on.
const Batch = 128

// Pause leaves the writer to those writes between steps.
const Pause = 100 * time.Millisecond

// Index is one store's search index inside a write transaction. The stores differ only in how a row's postings are
// replaced: a contentless index deletes them with the encoding that wrote them.
type Index interface {
	// ListRows lists up to limit rowids in (cursor, highWater], in order.
	ListRows(ctx context.Context, cursor, highWater, limit int64) ([]int64, error)
	// ReplacePostings re-indexes the rows in (cursor, through] from source into target.
	ReplacePostings(ctx context.Context, source, target, cursor, through int64) error
}

// RunStep converts up to Batch rows of f's open range, returning whether every format asked for is complete. The
// postings and the cursor commit together, quietly: the step changes no row that observers watch.
// The step that exhausts a range commits the cursor that lets the store's trigger open the next one, if one is asked.
func RunStep(ctx context.Context, f *database.File, open func(*sql.Tx) Index) (done bool, err error) {
	err = f.WriteQuiet(ctx, func(tx *sql.Tx) error {
		index, q := open(tx), rebuilddb.New(tx)
		state, err := q.SearchRebuildProgress(ctx)
		if err != nil {
			return err
		}
		if !tokenizer.IsRebuildRangeOpen(state.Cursor, state.HighWater) {
			done = true
			return nil
		}
		rows, err := index.ListRows(ctx, state.Cursor, state.HighWater, Batch)
		if err != nil {
			return err
		}
		cursor := state.HighWater
		if len(rows) == Batch {
			cursor = rows[len(rows)-1]
		}
		if len(rows) != 0 {
			if err := index.ReplacePostings(ctx, state.Source, state.Target, state.Cursor, cursor); err != nil {
				return err
			}
		}
		if err := q.AdvanceSearchRebuild(ctx, cursor); err != nil {
			return err
		}
		done = !tokenizer.IsRebuildRangeOpen(cursor, state.HighWater) && state.Target == state.Desired
		return nil
	})
	return done && err == nil, err
}

// RunPaced runs step until it reports done, fails or ctx ends, pausing between steps; it returns step's error or
// ctx's. Each caller decides what a failure means for its store, so it logs nothing.
func RunPaced(ctx context.Context, step func(context.Context) (done bool, err error)) error {
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		done, err := step(ctx)
		if err != nil || done {
			return err
		}
		pause := time.NewTimer(Pause)
		select {
		case <-ctx.Done():
			pause.Stop()
			return ctx.Err()
		case <-pause.C:
		}
	}
}
