package sqlitetest

import (
	"context"
	"database/sql"
	"errors"
	"io/fs"
	"strings"
	"testing"
	"testing/fstest"

	"telephone.computer/shared/sqltx"
)

// seeded's one migration stores a random id, so two files hold the same id only when one migration made both.
var seeded = fstest.MapFS{"0001_baseline.sql": {Data: []byte(
	"CREATE TABLE seed (id TEXT NOT NULL); INSERT INTO seed SELECT hex(randomblob(16)); CREATE TABLE row (x TEXT);")}}

// migrating opens dsn with mattn and applies migrations, as a product's opener does at start.
func migrating(ctx context.Context, dsn string, migrations fs.FS) (*sql.DB, error) {
	db, err := sql.Open("sqlite3", dsn)
	if err != nil {
		return nil, err
	}
	if _, err := sqltx.Up(ctx, db, migrations); err != nil {
		return nil, errors.Join(err, db.Close())
	}
	return db, nil
}

func rollback(ctx context.Context, path string) (*sql.DB, error) { return migrating(ctx, path, seeded) }

// wal opens the file in WAL mode, as the core opens core.sqlite: what a migration writes stays in the -wal file until
// the last connection closes.
func wal(ctx context.Context, path string) (*sql.DB, error) {
	return migrating(ctx, "file:"+path+"?_journal_mode=WAL", seeded)
}

func TestEachOpenCopiesOneMadeTemplate(t *testing.T) {
	t.Parallel()
	for name, tmpl := range map[string]*Template[*sql.DB]{
		"a rollback journal": New(rollback),
		"a WAL":              New(wal),
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			a, b := tmpl.Open(t), tmpl.Open(t)
			var idA, idB string
			if err := a.QueryRow(`SELECT id FROM seed`).Scan(&idA); err != nil {
				t.Fatal(err)
			}
			if err := b.QueryRow(`SELECT id FROM seed`).Scan(&idB); err != nil {
				t.Fatal(err)
			}
			if idA != idB {
				t.Errorf("seeds %s and %s: each Open made its own file", idA, idB)
			}
			if _, err := a.Exec(`INSERT INTO row VALUES ('a')`); err != nil {
				t.Fatal(err)
			}
			var rows int
			if err := b.QueryRow(`SELECT count(*) FROM row`).Scan(&rows); err != nil || rows != 0 {
				t.Errorf("the other copy holds %d rows (%v); want its own empty table", rows, err)
			}
		})
	}
}

func TestAnOpenerThatMakesNoFileOpensAnEmptyOne(t *testing.T) {
	t.Parallel()
	var tables int
	if err := Empty.Open(t).QueryRow(`SELECT count(*) FROM sqlite_schema`).Scan(&tables); err != nil || tables != 0 {
		t.Errorf("an empty file has %d tables (%v)", tables, err)
	}
}

func TestAMigratedFileHoldsWhatItsMigrationsMade(t *testing.T) {
	t.Parallel()
	var seeds int
	if err := Migrated(t, seeded).QueryRow(`SELECT count(*) FROM seed`).Scan(&seeds); err != nil || seeds != 1 {
		t.Errorf("the migrated file holds %d seeds (%v); want its migration's one", seeds, err)
	}
}

func broken(ctx context.Context, path string) (*sql.DB, error) {
	return migrating(ctx, path, fstest.MapFS{"0001_baseline.sql": {Data: []byte("CREATE TABLE")}})
}

func TestAFailingOpenerFailsEveryOpen(t *testing.T) {
	t.Parallel()
	tmpl := New(broken)
	for range 2 {
		if _, err := tmpl.bytes(); err == nil || !strings.Contains(err.Error(), "0001_baseline.sql") {
			t.Errorf("the template = %v; want the migration's error", err)
		}
	}
}
