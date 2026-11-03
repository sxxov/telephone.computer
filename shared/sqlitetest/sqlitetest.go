// Package sqlitetest opens the SQLite databases tests use, so every test that needs one opens it the same way.
package sqlitetest

import (
	"database/sql"
	"testing"

	_ "github.com/mattn/go-sqlite3" // registers the sqlite3 driver
)

// Open returns an empty in-memory database that the test closes when it ends. It holds one connection, because each
// connection to ":memory:" opens a database of its own.
func Open(t testing.TB) *sql.DB {
	t.Helper()
	db, err := sql.Open("sqlite3", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	return db
}
