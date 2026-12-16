// Package quoting stands in for a database whose every call fails as SQLite's can, quoting what it was bound in its
// error's text: a constraint names its values, and FTS5 quotes an expression it fails to parse. A test hands it to a
// generated Queries' New to prove that the content path binds what it reveals into the one call it names, and returns
// the database's error only wrapped, so the text it quotes reaches neither the caller's error nor a log line.
package quoting

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"sync"
	"testing"

	tenantdb "telephone.computer/server/store/tenant/gen"
)

// ErrRefused is what every error DB returns wraps, so a test can tell the database's error from another.
var ErrRefused = errors.New("quoting: the database refused the call")

// Call is the kind of call a case expects of DB.
type Call int

const (
	// Query is a read through QueryContext.
	Query Call = iota
	// Exec is a write through ExecContext.
	Exec
)

// DB is a sqlc DBTX that records the binds of each call it expects and fails it quoting them, and fails t on a call
// of another kind. Prepared statements and single-row reads, which no case expects, panic, as sqlc would scan the nil
// row a stand-in returned.
type DB struct {
	t       testing.TB
	expects Call
	mu      sync.Mutex
	bound   [][]any
}

// DB stands in for the handle a generated Queries runs on; every sqlc package's DBTX declares the same methods, so the
// tenant queries' stands for all of them, and suggest/gen stays server/suggest's (.golangci.yml's suggest-queries).
var _ tenantdb.DBTX = (*DB)(nil)

// New is a DB for t that expects calls of kind expects.
func New(t testing.TB, expects Call) *DB { return &DB{t: t, expects: expects} }

// ListBound is each expected call's binds, in the order they were made.
func (d *DB) ListBound() [][]any {
	d.mu.Lock()
	defer d.mu.Unlock()
	return append([][]any(nil), d.bound...)
}

func (d *DB) ExecContext(_ context.Context, _ string, args ...any) (sql.Result, error) {
	return nil, d.refuse(Exec, args)
}

func (d *DB) QueryContext(_ context.Context, _ string, args ...any) (*sql.Rows, error) {
	return nil, d.refuse(Query, args)
}

func (*DB) PrepareContext(context.Context, string) (*sql.Stmt, error) { panic("quoting: no statement") }

func (*DB) QueryRowContext(context.Context, string, ...any) *sql.Row {
	panic("quoting: no single-row read")
}

// refuse records args when call is the kind d expects, fails d's test when it is not, and returns the error a database
// quoting args would.
func (d *DB) refuse(call Call, args []any) error {
	if call != d.expects {
		d.t.Errorf("quoting: a call of kind %d, want only kind %d", call, d.expects)
	} else {
		d.mu.Lock()
		d.bound = append(d.bound, args)
		d.mu.Unlock()
	}
	return fmt.Errorf("constraint failed on %q: %w", args, ErrRefused)
}
