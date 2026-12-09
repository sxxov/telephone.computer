package ingest_test

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"testing"

	"telephone.computer/server/ingest"
	tenantdb "telephone.computer/server/store/tenant/gen"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/sensitive"
)

// fts5 is a tenant file whose every query fails as FTS5 fails to parse an expression: quoting it. It records the
// source's and target's expressions to distinguish the empty source plan from the target plan.
type fts5 struct {
	given []string
}

func (f *fts5) QueryContext(_ context.Context, _ string, args ...any) (*sql.Rows, error) {
	source, target := args[4], args[5]
	f.given = append(f.given, fmt.Sprintf("%v|%v", source, target))
	return nil, fmt.Errorf("fts5: syntax error near %q and %q", source, target)
}

func (*fts5) ExecContext(context.Context, string, ...any) (sql.Result, error) { panic("no write") }

func (*fts5) PrepareContext(context.Context, string) (*sql.Stmt, error) { panic("no statement") }

func (*fts5) QueryRowContext(context.Context, string, ...any) *sql.Row { panic("no progress read") }

// MatchMemories binds the words' plan as the query's parameter and returns the query's error wrapped, so the words it
// quotes never reach the caller; words with nothing to search for ask nothing.
func TestMatchMemoriesBindsThePlanAndReturnsNoWords(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		words  string
		asked  []string
		failed bool
	}{
		"words":                 {sink.Sentinel + " picnic", []string{`|"` + sink.Sentinel + `"* OR "picnic"*`}, true},
		"nothing to search for": {"!!! ？", nil, false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			db := &fts5{}
			rows, err := ingest.MatchMemories(t.Context(), tenantdb.New(db), sensitive.NewText(tc.words), `["c"]`, 5, 7, 7, 0, 0)
			if rows != nil || (err != nil) != tc.failed || strings.Join(db.given, "|") != strings.Join(tc.asked, "|") {
				t.Fatalf("rows %v, error %v, asked %q: want none, failed %v, asked %q", rows, err, db.given, tc.failed,
					tc.asked)
			}
			var wrapped *sensitive.Err
			if err != nil && (!errors.As(err, &wrapped) || strings.Contains(err.Error(), sink.Sentinel)) {
				t.Errorf("the error says %q, want it wrapped in sensitive.WrapErr", err)
			}
		})
	}
}

// Matching skips an idle source format and requires a supported format for every range it searches.
func TestMatchMemoriesPlansOnlyFormatsThatCanHaveMatches(t *testing.T) {
	t.Parallel()
	// Format 7 is the only shipped encoder. An unknown format makes using the wrong plan observable.
	const unknownFormat = 8
	for name, tc := range map[string]struct {
		source, target, highWater int64
		asked                     string
	}{
		"closed source": {source: unknownFormat, target: 7, asked: `|"明天"`},
		"open source":   {source: unknownFormat, target: 7, highWater: 1},
		"target":        {source: 7, target: unknownFormat},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			db := &fts5{}
			_, err := ingest.MatchMemories(t.Context(), tenantdb.New(db), sensitive.NewText("明天"), `["c"]`, 5,
				tc.source, tc.target, 0, tc.highWater)
			if got := strings.Join(db.given, "|"); got != tc.asked || err == nil {
				t.Errorf("MatchMemories bound %q and returned %v, want %q and an error", got, err, tc.asked)
			}
		})
	}
}
