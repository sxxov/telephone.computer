package store

import (
	"context"
	"encoding/json"

	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/searchtext"
)

// SearchMessages finds matching message rowids, newest first, using the plans and postings of one WAL snapshot.
func (s *Store) SearchMessages(ctx context.Context, query string, limit int64) ([]int64, error) {
	var rowids []int64
	err := s.Read(ctx, func(q *coredb.Queries) error {
		state, err := q.SearchRebuildProgress(ctx)
		if err != nil {
			return err
		}
		var source searchtext.Plan
		if state.Cursor < state.HighWater {
			source, err = searchtext.ParseQueryAs(state.Source, query)
			if err != nil {
				return err
			}
		}
		target, err := searchtext.ParseQueryAs(state.Target, query)
		if err != nil {
			return err
		}
		rowids, err = searchMessages(ctx, q, source, target, limit)
		return err
	})
	return rowids, err
}

func searchMessages(ctx context.Context, q *coredb.Queries, source, target searchtext.Plan, limit int64) ([]int64, error) {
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
