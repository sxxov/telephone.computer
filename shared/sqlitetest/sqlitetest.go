// Package sqlitetest opens the SQLite databases tests use, so every test that needs one opens it the same way: a real
// file of its own, opened as the product opens its files, and copied from a template that the test binary migrates
// once per opener and set of migrations.
package sqlitetest

import (
	"context"
	"database/sql"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"

	_ "github.com/mattn/go-sqlite3" // registers the sqlite3 driver, for Mattn

	"telephone.computer/shared/migrate"
)

// Open returns a database file in the test's temporary directory, opened by open, which the test closes when it ends.
// open is the product's own opener, so the test runs under the product's driver and pragmas; it depends on its path
// alone. The file holds migrations applied, as migrate.Up applies them, or is empty when migrations is nil. Each test
// gets its own copy of a template file migrated once per test binary, opener and set of migrations, so a test pays for
// a file copy, not for the schema.
func Open(t testing.TB, open func(path string) (*sql.DB, error), migrations fs.FS) *sql.DB {
	t.Helper()
	path := filepath.Join(t.TempDir(), "test.db")
	if migrations != nil {
		b, err := template(open, migrations)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, b, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	db, err := open(path)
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

// Mattn opens path with mattn/go-sqlite3 and its defaults. It is the opener of tests whose code has no opener of its
// own: shared's packages, which both products use, and the tools. A product's tests pass the product's opener.
func Mattn(path string) (*sql.DB, error) {
	return sql.Open("sqlite3", path)
}

// templates are the template files' bytes, by their opener and their migrations' names and digests.
var templates sync.Map

type templateFile struct {
	once  sync.Once
	bytes []byte
	err   error
}

// template returns the bytes of a database file that open opened and migrations were applied to, migrating it on the
// first call for that opener and set of files.
func template(open func(path string) (*sql.DB, error), migrations fs.FS) ([]byte, error) {
	records, err := migrate.Files(migrations)
	if err != nil {
		return nil, err
	}
	var key strings.Builder
	fmt.Fprintf(&key, "%x\n", reflect.ValueOf(open).Pointer())
	for _, r := range records {
		key.WriteString(r.Name + " " + r.Digest + "\n")
	}
	entry, _ := templates.LoadOrStore(key.String(), &templateFile{})
	tf := entry.(*templateFile)
	tf.once.Do(func() { tf.bytes, tf.err = migrated(open, migrations) })
	return tf.bytes, tf.err
}

// migrated applies migrations to a new file and returns its bytes. The file is removed: a template lives in memory.
func migrated(open func(path string) (*sql.DB, error), migrations fs.FS) (b []byte, err error) {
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
	db, err := open(path)
	if err != nil {
		return nil, err
	}
	_, err = migrate.Up(context.Background(), db, migrations)
	if closeErr := db.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return nil, err
	}
	return os.ReadFile(path)
}
