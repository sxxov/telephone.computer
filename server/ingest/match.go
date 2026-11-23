package ingest

import (
	"context"

	tenantdb "telephone.computer/server/store/tenant/gen"
	"telephone.computer/shared/searchtext"
	"telephone.computer/shared/sensitive"
)

// MatchMemories is Space search's request encoder (scope.Encoders), as llm.encode is the gateway's: it reveals words,
// the target's and its context's text, plans them with searchtext, and binds the plan's terms, joined by OR, as the
// parameter of the one query that finds the BM25 candidates among chats, a JSON array of chat keys, in the tenant file
// db reads. While the file's search rebuild has a range open (store.RebuildSearchStep), the words are planned for both
// formats, each matched against the rows its format indexed, in the snapshot db reads. The words and the plans go
// nowhere else: it returns the rows and an error alone, wrapped, since SQLite's FTS5 quotes an expression it fails to
// parse. Words with nothing to search for match nothing.
func MatchMemories(ctx context.Context, db *tenantdb.Queries, words sensitive.Text, chats string, limit int64) (
	[]tenantdb.MatchingMemoriesRow, error,
) {
	state, err := db.SearchRebuildProgress(ctx)
	if err != nil {
		return nil, sensitive.NewErr(err)
	}
	var source searchtext.Plan
	if state.Cursor < state.HighWater {
		if source, err = searchtext.ParseQueryAs(state.Source, sensitive.RevealText(words)); err != nil {
			return nil, sensitive.NewErr(err)
		}
	}
	target, err := searchtext.ParseQueryAs(state.Target, sensitive.RevealText(words))
	if err != nil {
		return nil, sensitive.NewErr(err)
	}
	if source.Any == "" && target.Any == "" {
		return nil, nil
	}
	rows, err := db.MatchingMemories(ctx, tenantdb.MatchingMemoriesParams{
		SourceMatch: source.Any, TargetMatch: target.Any, Chats: chats, Limit: limit,
	})
	return rows, sensitive.NewErr(err)
}
