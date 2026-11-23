package store

import (
	"context"
	"database/sql"

	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/searchtext/rebuild"
)

// RebuildStep converts a bounded range of message_fts (rebuild.RunStep), returning whether all requested formats are
// complete.
func (s *Store) RebuildStep(ctx context.Context) (done bool, err error) {
	return rebuild.RunStep(ctx, s.file, openMessageIndex)
}

// messageIndex is message_fts, which is contentless: a row's postings are deleted with the encoding that wrote them.
type messageIndex struct{ q *coredb.Queries }

func openMessageIndex(tx *sql.Tx) rebuild.Index { return messageIndex{coredb.New(tx)} }

func (m messageIndex) ReadProgress(ctx context.Context) (rebuild.Progress, error) {
	state, err := m.q.SearchRebuildProgress(ctx)
	return rebuild.Progress{Source: state.Source, Target: state.Target, Desired: state.Desired,
		Cursor: state.Cursor, HighWater: state.HighWater}, err
}

func (m messageIndex) ListRows(ctx context.Context, cursor, highWater, limit int64) ([]int64, error) {
	return m.q.SearchRebuildRows(ctx, coredb.SearchRebuildRowsParams{
		Cursor: cursor, HighWater: highWater, BatchSize: limit,
	})
}

func (m messageIndex) ReplacePostings(ctx context.Context, source, target, cursor, through int64) error {
	if err := m.q.DeleteSearchPostings(ctx, coredb.DeleteSearchPostingsParams{
		Format: source, Cursor: cursor, Through: through,
	}); err != nil {
		return err
	}
	return m.q.InsertSearchPostings(ctx, coredb.InsertSearchPostingsParams{
		Format: target, Cursor: cursor, Through: through,
	})
}

func (m messageIndex) AdvanceCursor(ctx context.Context, cursor int64) error {
	return m.q.AdvanceSearchRebuild(ctx, cursor)
}
