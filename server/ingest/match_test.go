package ingest_test

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"testing"

	"telephone.computer/server/ingest"
	"telephone.computer/server/store"
	tenantdb "telephone.computer/server/store/tenant/gen"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/sensitive"
)

// fts5 is a tenant file whose every query fails as FTS5 fails to parse an expression: quoting it. It records the
// expressions it was given, the source's and the target's, and reads the search rebuild's state from a real tenant file's transaction.
type fts5 struct {
	given []string
	file  *sql.Tx
}

func (f *fts5) QueryContext(_ context.Context, _ string, args ...any) (*sql.Rows, error) {
	f.given = append(f.given, fmt.Sprintf("%v|%v", args[0], args[2]))
	return nil, fmt.Errorf("fts5: syntax error near %q", args[0])
}

func (*fts5) ExecContext(context.Context, string, ...any) (sql.Result, error) { panic("no write") }

func (*fts5) PrepareContext(context.Context, string) (*sql.Stmt, error) { panic("no statement") }

func (f *fts5) QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row {
	return f.file.QueryRowContext(ctx, query, args...)
}

// MatchMemories binds the words' plan as the query's parameter and returns the query's error wrapped, so the words it
// quotes never reach the caller; words with nothing to search for ask nothing.
func TestMatchMemoriesBindsThePlanAndReturnsNoWords(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		words  string
		asked  []string
		failed bool
	}{
		"words":                 {logtest.Sentinel + " picnic", []string{`|"` + logtest.Sentinel + `"* OR "picnic"*`}, true},
		"nothing to search for": {"!!! ？", nil, false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f, err := store.OpenTenant(t.Context(), filepath.Join(t.TempDir(), "tenant.db"))
			if err != nil {
				t.Fatal(err)
			}
			defer func() {
				if err := f.Close(); err != nil {
					t.Error(err)
				}
			}()
			var rows []tenantdb.MatchingMemoriesRow
			db := &fts5{}
			if read := f.Read(t.Context(), func(tx *sql.Tx) error {
				db.file = tx
				rows, err = ingest.MatchMemories(t.Context(), tenantdb.New(db), sensitive.NewText(tc.words), `["c"]`, 5)
				return nil
			}); read != nil {
				t.Fatal(read)
			}
			if rows != nil || (err != nil) != tc.failed || strings.Join(db.given, "|") != strings.Join(tc.asked, "|") {
				t.Fatalf("rows %v, error %v, asked %q: want none, failed %v, asked %q", rows, err, db.given, tc.failed,
					tc.asked)
			}
			var wrapped *sensitive.Err
			if err != nil && (!errors.As(err, &wrapped) || strings.Contains(err.Error(), logtest.Sentinel)) {
				t.Errorf("the error says %q, want it wrapped in sensitive.NewErr", err)
			}
		})
	}
}
