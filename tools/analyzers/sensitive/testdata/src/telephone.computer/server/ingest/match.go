package ingest

import (
	"context"
	"errors"
	"fmt"
	"log/slog"

	tenantdb "telephone.computer/server/store/tenant/gen"
	"telephone.computer/shared/searchtext"
	"telephone.computer/shared/sensitive"
)

// matched is a package variable, which every request shares.
var matched string

// Searched is an ingest struct, which outlives the call.
type Searched struct{ Words string }

var searched Searched

// MatchMemories is the search's request encoder (scope.Encoders): the revealed words go to searchtext.ParseQuery, and
// the plan's Any into the one query's parameter. Its real body is the first and last lines; each line between is a
// leak around it that the analyzer still finds. The analyzer follows the revealed words, not the plan another
// package's function returns of them: the signature, rows and an error, is what keeps the plan in.
func MatchMemories(ctx context.Context, db *tenantdb.Queries, words sensitive.Text, chats string, limit int64) (
	[]tenantdb.MatchingMemoriesRow, error,
) {
	plan := searchtext.ParseQuery(sensitive.RevealText(words))
	if plan.Any == "" {
		return nil, nil
	}
	rows, err := db.MatchingMemories(ctx, tenantdb.MatchingMemoriesParams{Match: plan.Any, Chats: chats, Limit: limit})
	if errors.Is(err, context.Canceled) {
		return nil, err // want `returns an error made outside`
	}
	// A known miss: the analyzer does not follow a value another package's function returns of revealed words, so
	// the plan's Any written to a package variable goes unflagged. V2-59's swap ("a followed call's result") must make
	// this line a want; until then the signature, rows and an error, and review keep the plan in (0024's security
	// decision).
	matched = plan.Any
	matched = sensitive.RevealText(words)                          // want `a revealed value goes where it may leave`
	searched.Words = sensitive.RevealText(words)                   // want `a revealed value goes where it may leave`
	slog.Info("matched", "words", sensitive.RevealText(words))     // want `a revealed value goes where it may leave`
	_ = fmt.Errorf("no match for %s", sensitive.RevealText(words)) // want `a revealed value goes where it may leave`
	return rows, sensitive.NewErr(err)
}

// The same reveal, parse and query in a function the scope does not list: its words may leave.
func matchUnlisted(ctx context.Context, db *tenantdb.Queries, words sensitive.Text) error {
	plan := searchtext.ParseQuery(sensitive.RevealText(words)) // want `a revealed value goes where it may leave`
	_, err := db.MatchingMemories(ctx, tenantdb.MatchingMemoriesParams{Match: plan.Any})
	return sensitive.NewErr(err)
}
