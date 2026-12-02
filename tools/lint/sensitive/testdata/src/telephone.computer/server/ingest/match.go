package ingest

import (
	"context"
	"errors"
	"fmt"
	"log/slog"

	tenantdb "telephone.computer/server/store/tenant/gen"
	"telephone.computer/shared/sensitive"
	"telephone.computer/shared/tokenizer"
)

// matched is a package variable, which every request shares.
var matched string

// Searched is an ingest struct, which outlives the call.
type Searched struct{ Words string }

var searched Searched

// MatchMemories is the search's request encoder (scope.Encoders): the revealed words go to tokenizer.ParseQuery, and
// the plan's Any into the one query's parameter. Its real body is the first and last lines; each line between is a
// leak around it that the analyzer still finds. In an encoder's body, what another package's function returns
// holds what it was handed, so the plan holds the revealed words.
func MatchMemories(ctx context.Context, db *tenantdb.Queries, words sensitive.Text, chats string, limit int64) (
	[]tenantdb.ListMatchingMemoriesRow, error,
) {
	plan := tokenizer.ParseQuery(sensitive.RevealText(words))
	if plan.Any == "" {
		return nil, nil
	}
	rows, err := db.ListMatchingMemories(ctx, tenantdb.ListMatchingMemoriesParams{Match: plan.Any, Chats: chats, Limit: limit})
	if errors.Is(err, context.Canceled) {
		return nil, err // want `returns an error made outside`
	}
	matched = plan.Any                                             // want `a revealed value goes where it may leave`
	matched = sensitive.RevealText(words)                          // want `a revealed value goes where it may leave`
	searched.Words = sensitive.RevealText(words)                   // want `a revealed value goes where it may leave`
	slog.Info("matched", "words", sensitive.RevealText(words))     // want `a revealed value goes where it may leave`
	_ = fmt.Errorf("no match for %s", sensitive.RevealText(words)) // want `a revealed value goes where it may leave`
	return rows, sensitive.WrapErr(err)
}

// The same reveal, parse and query in a function the scope does not list: its words may leave.
func matchUnlisted(ctx context.Context, db *tenantdb.Queries, words sensitive.Text) error {
	plan := tokenizer.ParseQuery(sensitive.RevealText(words)) // want `a revealed value goes where it may leave`
	_, err := db.ListMatchingMemories(ctx, tenantdb.ListMatchingMemoriesParams{Match: plan.Any})
	return sensitive.WrapErr(err)
}
