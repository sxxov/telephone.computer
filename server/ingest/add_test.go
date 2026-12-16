package ingest_test

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"testing"

	"telephone.computer/server/ingest"
	tenantdb "telephone.computer/server/store/tenant/gen"
	suggestdb "telephone.computer/server/suggest/gen"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sensitive"
)

// quoting is a database whose every write fails as a constraint can, quoting what it was bound. It records the binds.
type quoting struct {
	bound []any
}

func (q *quoting) ExecContext(_ context.Context, _ string, args ...any) (sql.Result, error) {
	q.bound = args
	return nil, fmt.Errorf("constraint failed: %q: %w", args, sql.ErrConnDone)
}

func (*quoting) PrepareContext(context.Context, string) (*sql.Stmt, error) { panic("no statement") }

func (*quoting) QueryContext(context.Context, string, ...any) (*sql.Rows, error) { panic("no read") }

func (*quoting) QueryRowContext(context.Context, string, ...any) *sql.Row { panic("no read") }

// Each bind hands the database the model's text as the row's text, and returns the database's error wrapped, so the
// text it quotes reaches neither the caller's error nor a log line of it, which still says what it was.
func TestTheBindsRevealTheTextOnlyToTheirInsert(t *testing.T) {
	t.Parallel()
	text := "Aisha's code is " + sink.Sentinel
	for name, bind := range map[string]func(context.Context, *quoting) error{
		"a memory": func(ctx context.Context, db *quoting) error {
			return ingest.AddMemory(ctx, tenantdb.New(db), tenantdb.AddMemoryParams{ID: "m1"}, sensitive.NewText(text))
		},
		"an option": func(ctx context.Context, db *quoting) error {
			return ingest.AddOption(ctx, suggestdb.New(db), suggestdb.AddOptionParams{CacheID: 1}, sensitive.NewText(text))
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			w := sink.New(t)
			db := &quoting{}
			err := bind(t.Context(), db)
			if !slices.Contains(db.bound, any(text)) {
				t.Errorf("bound %d values, none of them the text", len(db.bound))
			}
			var wrapped *sensitive.Err
			if !errors.As(err, &wrapped) || !errors.Is(err, sql.ErrConnDone) {
				t.Errorf("the bind returned %T, want the database's error wrapped in sensitive.WrapErr", err)
			}
			if form, held := sink.FindSentinel(fmt.Sprintf("%v %+v %#v", err, err, err)); held {
				t.Errorf("the error holds the text, %s", form)
			}
			logging.New(w).Error("the bind failed", logging.Attr.LogErr(err))
			sink.Clean(t, w, "the bind failed")
		})
	}
}
