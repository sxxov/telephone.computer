package store

import (
	"context"
	"database/sql"
	"encoding/json"

	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/tokenizer"
	rebuilddb "telephone.computer/shared/tokenizer/rebuild/gen"
)

// SearchMessages finds matching message rowids, newest first, using the plans and postings of one WAL snapshot.
func (s *Store) SearchMessages(ctx context.Context, query string, limit int64) ([]int64, error) {
	var rowids []int64
	err := s.file.Read(ctx, func(tx *sql.Tx) error {
		state, err := rebuilddb.New(tx).SearchRebuildProgress(ctx)
		if err != nil {
			return err
		}
		source, target, err := tokenizer.ParseQueryForRanges(state.Source, state.Target, state.Cursor,
			state.HighWater, query)
		if err != nil {
			return err
		}
		rowids, err = searchByPlans(ctx, coredb.New(tx), source, target, limit)
		return err
	})
	return rowids, err
}

func searchByPlans(ctx context.Context, q *coredb.Queries, source, target tokenizer.Plan, limit int64) (
	[]int64, error,
) {
	sourceConfirm, err := json.Marshal(source.Confirm)
	if err != nil {
		return nil, err
	}
	targetConfirm, err := json.Marshal(target.Confirm)
	if err != nil {
		return nil, err
	}
	return q.SearchMessages(ctx, coredb.SearchMessagesParams{
		SourceMatch: source.Match, SourceConfirm: string(sourceConfirm), TargetMatch: target.Match,
		TargetConfirm: string(targetConfirm), Limit: limit,
	})
}
