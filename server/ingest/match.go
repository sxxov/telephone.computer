package ingest

import (
	"context"

	tenantdb "telephone.computer/server/store/tenant/gen"
	"telephone.computer/shared/sensitive"
	"telephone.computer/shared/tokenizer"
)

// MatchMemories is Space search's request encoder (scope.Encoders), as llm.encode is the gateway's: it reveals words,
// the target's and its context's text, plans them with tokenizer, and binds the plan's terms, joined by OR, as the
// parameter of the one query that finds the BM25 candidates among chats, a JSON array of chat keys, in the tenant file
// db reads. The words and the plans go nowhere else: it returns the rows and an error alone, wrapped, since SQLite's
// FTS5 quotes an expression it fails to parse. Words with nothing to search for match nothing.
//
// sourceFormat, targetFormat, cursor and highWater are the file's rebuild progress, which the caller reads in db's
// transaction, so each row is matched in the format that indexed it.
func MatchMemories(ctx context.Context, db *tenantdb.Queries, words sensitive.Text, chats string, limit int64,
	sourceFormat, targetFormat, cursor, highWater int64) (
	[]tenantdb.ListMatchingMemoriesRow, error,
) {
	source, target, err := tokenizer.ParseQueryForRanges(sourceFormat, targetFormat, cursor, highWater,
		sensitive.RevealText(words))
	if err != nil {
		return nil, sensitive.WrapErr(err)
	}
	if source.Any == "" && target.Any == "" {
		return nil, nil
	}
	rows, err := db.ListMatchingMemories(ctx, tenantdb.ListMatchingMemoriesParams{
		Cursor: cursor, HighWater: highWater, SourceMatch: source.Any, TargetMatch: target.Any, Chats: chats, Limit: limit,
	})
	return rows, sensitive.WrapErr(err)
}
