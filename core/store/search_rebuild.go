package store

import (
	"context"
	"database/sql"

	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/tokenizer/rebuild"
)

func (s *Store) RebuildSearchStep(ctx context.Context) (done bool, err error) {
	return rebuild.RunStep(ctx, s.file, openMessageSearchIndex)
}

// messageSearchIndex is message_fts, which is contentless: a row's postings are deleted with the encoding that wrote
// them.
type messageSearchIndex struct{ q *coredb.Queries }

func openMessageSearchIndex(tx *sql.Tx) rebuild.Index { return messageSearchIndex{coredb.New(tx)} }

func (m messageSearchIndex) ListRows(ctx context.Context, cursor, highWater, limit int64) ([]int64, error) {
	return m.q.SearchRebuildRows(ctx, coredb.SearchRebuildRowsParams{
		Cursor: cursor, HighWater: highWater, BatchSize: limit,
	})
}

func (m messageSearchIndex) ReplacePostings(ctx context.Context, source, target, cursor, through int64) error {
	if err := m.q.DeleteSearchPostings(ctx, coredb.DeleteSearchPostingsParams{
		Format: source, Cursor: cursor, Through: through, Written: writtenMessageKinds[0], OrWritten: writtenMessageKinds[1],
	}); err != nil {
		return err
	}
	return m.q.InsertSearchPostings(ctx, coredb.InsertSearchPostingsParams{
		Format: target, Cursor: cursor, Through: through, Written: writtenMessageKinds[0], OrWritten: writtenMessageKinds[1],
	})
}
