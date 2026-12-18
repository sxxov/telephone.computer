// Package templates opens the SQLite databases tests use, so every test that needs one opens it the same way: a real
// file of its own, opened as the product opens its files, and copied from a template file the test binary makes once.
package templates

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

	"telephone.computer/shared/database"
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
	return Seed(open, nil)
}

// Seed returns the template of the files open makes, as New does, holding the rows seed then writes to the file once,
// over Mattn: rows every test of a package needs that no query of the product writes yet, such as an account's own id
// on its network before the core's bridge records one. A nil seed writes none.
func Seed[T io.Closer](open func(ctx context.Context, path string) (T, error),
	seed func(ctx context.Context, db *sql.DB) error,
) *Template[T] {
	return &Template[T]{open: open, bytes: sync.OnceValues(func() ([]byte, error) { return makeTemplate(open, seed) })}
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

// OpenSchema returns a copy of the template opened with Mattn, not by the template's opener: the file the product makes
// at start, for a tool's test to read its schema, such as an arch test over a store whose migrations call a function
// only the product's connections have. The test closes it when it ends.
func (tmpl *Template[T]) OpenSchema(t testing.TB) *sql.DB {
	t.Helper()
	return (&Template[*sql.DB]{open: OpenMattn, bytes: tmpl.bytes}).Open(t)
}

// OpenMattn opens path with mattn/go-sqlite3 and its defaults, and migrates nothing. It is the opener of tests whose
// code has no opener of its own: shared's packages, which both products use, and the tools.
func OpenMattn(_ context.Context, path string) (*sql.DB, error) {
	return sql.Open("sqlite3", path)
}

// WriteDatabase writes a SQLite file at path, making its folder, by running each statement in order over Mattn on one
// connection, so a pragma holds for the statements after it, and closes it, leaving nothing beside the file: a database
// a test then reads as a file, as the replay review reads a committed one.
func WriteDatabase(t testing.TB, path string, statements ...string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	db, err := OpenMattn(t.Context(), database.FormatSQLiteURI(path, ""))
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	for _, statement := range statements {
		if _, err := db.ExecContext(t.Context(), statement); err != nil {
			t.Fatal(errors.Join(err, db.Close()))
		}
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
}

// Empty is the template of Mattn's empty files.
var Empty = New(OpenMattn)

// OpenMigrated returns one of Empty's files with migrations applied to it, as database.Migrate applies them at
// start: the schema a tool's test reads, such as an arch test over a store's migrations or its queries.
func OpenMigrated(t testing.TB, migrations fs.FS) *sql.DB {
	t.Helper()
	db := Empty.Open(t)
	if _, err := database.Migrate(t.Context(), db, migrations); err != nil {
		t.Fatal(err)
	}
	return db
}

// makeTemplate returns the bytes of the file open makes of an empty path, with what seed, when there is one, then
// writes to it over Mattn, or nil when they make none. The file is removed: a template lives in memory.
func makeTemplate[T io.Closer](open func(ctx context.Context, path string) (T, error),
	seed func(ctx context.Context, db *sql.DB) error,
) (b []byte, err error) {
	dir, err := os.MkdirTemp("", "templates")
	if err != nil {
		return nil, err
	}
	defer func() {
		if rm := os.RemoveAll(dir); err == nil {
			err = rm
		}
	}()
	path := filepath.Join(dir, "template.db")
	ctx := context.Background()
	db, err := open(ctx, path)
	if err != nil {
		return nil, err
	}
	if err := db.Close(); err != nil {
		return nil, err
	}
	if seed != nil {
		// Closing the last connection writes a WAL's pages into the file, so the bytes hold the seed.
		raw, err := OpenMattn(ctx, path)
		if err != nil {
			return nil, err
		}
		if err := errors.Join(seed(ctx, raw), raw.Close()); err != nil {
			return nil, err
		}
	}
	b, err = os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	return b, err
}
