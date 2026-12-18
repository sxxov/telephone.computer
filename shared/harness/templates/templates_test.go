package templates

import (
	"context"
	"database/sql"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"testing/fstest"

	"github.com/mattn/go-sqlite3"

	"telephone.computer/shared/database"
)

// seeded's one migration stores a random id, so two files hold the same id only when one migration made both.
var seeded = fstest.MapFS{"0001_baseline.sql": {Data: []byte(
	"CREATE TABLE seed (id TEXT NOT NULL); INSERT INTO seed SELECT hex(randomblob(16)); CREATE TABLE row (x TEXT);")}}

// openMigrating opens dsn with mattn and applies migrations, as a product's opener does at start.
func openMigrating(ctx context.Context, dsn string, migrations fs.FS) (*sql.DB, error) {
	db, err := sql.Open("sqlite3", dsn)
	if err != nil {
		return nil, err
	}
	if _, err := database.Migrate(ctx, db, migrations); err != nil {
		return nil, errors.Join(err, db.Close())
	}
	return db, nil
}

func openRollback(ctx context.Context, path string) (*sql.DB, error) {
	return openMigrating(ctx, path, seeded)
}

// openWAL opens the file in WAL mode, as the core opens core.sqlite: what a migration writes stays in the -wal file
// until the last connection closes.
func openWAL(ctx context.Context, path string) (*sql.DB, error) {
	return openMigrating(ctx, "file:"+path+"?_journal_mode=WAL", seeded)
}

func TestEachOpenCopiesOneMadeTemplate(t *testing.T) {
	t.Parallel()
	for name, tmpl := range map[string]*Template[*sql.DB]{
		"a rollback journal": New(openRollback),
		"a WAL":              New(openWAL),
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

// A seeded template's every copy holds what its opener made and the rows its seed wrote, which the seed writes once.
func TestASeededTemplateHoldsItsSeedsRows(t *testing.T) {
	t.Parallel()
	for name, open := range map[string]func(context.Context, string) (*sql.DB, error){
		"a rollback journal": openRollback,
		"a WAL":              openWAL,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			var seeds atomic.Int32
			tmpl := Seed(open, func(ctx context.Context, db *sql.DB) error {
				seeds.Add(1)
				_, err := db.ExecContext(ctx, `INSERT INTO row VALUES ('seeded')`)
				return err
			})
			for range 2 {
				var rows int
				if err := tmpl.Open(t).QueryRow(`SELECT count(*) FROM row WHERE x = 'seeded'`).Scan(&rows); err != nil ||
					rows != 1 {
					t.Errorf("a copy holds %d seeded rows (%v); want the seed's one", rows, err)
				}
			}
			if n := seeds.Load(); n != 1 {
				t.Errorf("the seed ran %d times; want once", n)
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
	if err := OpenMigrated(t, seeded).QueryRow(`SELECT count(*) FROM seed`).Scan(&seeds); err != nil || seeds != 1 {
		t.Errorf("the migrated file holds %d seeds (%v); want its migration's one", seeds, err)
	}
}

// sevens' connections have seven(), as a product's connections have functions of their own that a migration may call,
// such as the core's searchtext_index.
var sevens = &sqlite3.SQLiteDriver{ConnectHook: func(conn *sqlite3.SQLiteConn) error {
	return conn.RegisterFunc("seven", func() int64 { return 7 }, true)
}}

// openWithSeven opens path with sevens and applies a migration that calls seven().
func openWithSeven(ctx context.Context, path string) (*sql.DB, error) {
	db := sql.OpenDB(database.Connector{DSN: path, SQLite: sevens})
	if _, err := database.Migrate(ctx, db, fstest.MapFS{"0001_baseline.sql": {Data: []byte(
		"CREATE TABLE t (x INTEGER NOT NULL); INSERT INTO t VALUES (seven());")}}); err != nil {
		return nil, errors.Join(err, db.Close())
	}
	return db, nil
}

func TestASchemaIsTheFileItsOpenerMadeOpenedWithoutTheOpenersFunctions(t *testing.T) {
	t.Parallel()
	db := New(openWithSeven).OpenSchema(t)
	var x int
	if err := db.QueryRow(`SELECT x FROM t`).Scan(&x); err != nil || x != 7 {
		t.Errorf("the schema's row is %d (%v); want the opener's migration's 7", x, err)
	}
	if err := db.QueryRow(`SELECT seven()`).Scan(&x); err == nil {
		t.Error("the schema's connection has the opener's function; want Mattn's, which has none")
	}
}

func openBroken(ctx context.Context, path string) (*sql.DB, error) {
	return openMigrating(ctx, path, fstest.MapFS{"0001_baseline.sql": {Data: []byte("CREATE TABLE")}})
}

func TestAFailingOpenerFailsEveryOpen(t *testing.T) {
	t.Parallel()
	tmpl := New(openBroken)
	for range 2 {
		if _, err := tmpl.bytes(); err == nil || !strings.Contains(err.Error(), "0001_baseline.sql") {
			t.Errorf("the template = %v; want the migration's error", err)
		}
	}
}

// A written database holds what its statements wrote, a pragma among them on the one connection they share, and its
// writer leaves nothing beside it, a write-ahead database's log included.
func TestAWrittenDatabaseHoldsItsRowsAndNothingBesideIt(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "data", "core.sqlite")
	WriteDatabase(t, path, "PRAGMA journal_mode = WAL", "PRAGMA secure_delete = OFF", "CREATE TABLE t (a TEXT)",
		"INSERT INTO t VALUES ('kept'), ('deleted')", "DELETE FROM t WHERE a = 'deleted'")
	written, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(written), "deleted") {
		t.Error("the deleted row's text is gone: secure_delete = OFF did not hold for the statements after it")
	}
	for _, suffix := range []string{"-wal", "-shm", "-journal"} {
		if _, err := os.Stat(path + suffix); !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("the writer left %s beside the database: %v", suffix, err)
		}
	}
	db, err := OpenMattn(t.Context(), database.FormatSQLiteURI(path, "mode=ro"))
	if err != nil {
		t.Fatal(err)
	}
	var rows int
	if err := errors.Join(db.QueryRow("SELECT count(*) FROM t WHERE a = 'kept'").Scan(&rows), db.Close()); err != nil || rows != 1 {
		t.Errorf("%d kept rows, %v; want 1", rows, err)
	}
}
