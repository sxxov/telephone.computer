// Package sqlitetest opens the SQLite databases tests use, so every test that needs one opens it the same way: a real
// file of its own, opened as the product opens its files, and copied from a template file the test binary makes once.
package sqlitetest

import (
	"context"
	"database/sql"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"sync"
	"testing"

	_ "github.com/mattn/go-sqlite3" // registers the sqlite3 driver, for Mattn

	"telephone.computer/shared/sqltx"
)

// A Template is a database file a test binary makes once, when a test first opens it, by opening an empty file the
// way the product opens one at start, migrations and all. Each test opens a copy of its own, so it pays for a file
// copy, not for the schema. Keep a Template in a package variable, so the package's tests share it.
type Template[T io.Closer] struct {
	open  func(ctx context.Context, path string) (T, error)
	bytes func() ([]byte, error)
}

// New returns the template of the files open makes. open is the product's own opener, such as the core's store.Open,
// which migrates the file it opens, so a test runs under the product's driver, connection functions and pragmas. What
// it makes depends on its path alone.
func New[T io.Closer](open func(ctx context.Context, path string) (T, error)) *Template[T] {
	return &Template[T]{open: open, bytes: sync.OnceValues(func() ([]byte, error) { return made(open) })}
}

// Open returns a copy of the template in the test's temporary directory, opened by the template's opener, which the
// test closes when it ends. A test in a synctest bubble opens it inside the bubble, where its connection pool's
// goroutines are ones the bubble can wait on.
func (tmpl *Template[T]) Open(t testing.TB) T {
	t.Helper()
	b, err := tmpl.bytes()
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "test.db")
	if b != nil {
		if err := os.WriteFile(path, b, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	db, err := tmpl.open(t.Context(), path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	return db
}

// Schema returns a copy of the template opened with Mattn, not by the template's opener: the file the product makes at
// start, for a tool's test to read its schema, such as an arch test over a store whose migrations call a function only
// the product's connections have. The test closes it when it ends.
func (tmpl *Template[T]) Schema(t testing.TB) *sql.DB {
	t.Helper()
	return (&Template[*sql.DB]{open: Mattn, bytes: tmpl.bytes}).Open(t)
}

// Mattn opens path with mattn/go-sqlite3 and its defaults, and migrates nothing. It is the opener of tests whose code
// has no opener of its own: shared's packages, which both products use, and the tools.
func Mattn(_ context.Context, path string) (*sql.DB, error) {
	return sql.Open("sqlite3", path)
}

// Empty is the template of Mattn's empty files.
var Empty = New(Mattn)

// Migrated returns one of Empty's files with migrations applied to it, as sqltx.Up applies them at start: the schema
// a tool's test reads, such as an arch test over a store's migrations or its queries.
func Migrated(t testing.TB, migrations fs.FS) *sql.DB {
	t.Helper()
	db := Empty.Open(t)
	if _, err := sqltx.Up(t.Context(), db, migrations); err != nil {
		t.Fatal(err)
	}
	return db
}

// made returns the bytes of the file open makes of an empty path, or nil when it makes none. The file is removed: a
// template lives in memory.
func made[T io.Closer](open func(ctx context.Context, path string) (T, error)) (b []byte, err error) {
	dir, err := os.MkdirTemp("", "sqlitetest")
	if err != nil {
		return nil, err
	}
	defer func() {
		if rm := os.RemoveAll(dir); err == nil {
			err = rm
		}
	}()
	path := filepath.Join(dir, "template.db")
	db, err := open(context.Background(), path)
	if err != nil {
		return nil, err
	}
	if err := db.Close(); err != nil {
		return nil, err
	}
	b, err = os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	return b, err
}
