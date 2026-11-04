package sqltx_test

import (
	"database/sql"
	"errors"
	"path/filepath"
	"testing"
	"testing/fstest"

	"telephone.computer/shared/migrate"
	"telephone.computer/shared/sqlitetest"
	"telephone.computer/shared/sqltx"
)

var errFailed = errors.New("the unit of work failed")

// rows counts t's rows.
func rows(db *sql.DB) (int, error) {
	var n int
	err := db.QueryRow("SELECT count(*) FROM t").Scan(&n)
	return n, err
}

// Write keeps all of a unit of work or none of it, and Read keeps none of what its function wrote.
func TestAUnitOfWorkCommitsWholeOrNotAtAll(t *testing.T) {
	t.Parallel()
	insert := func(tx *sql.Tx) error {
		_, err := tx.Exec("INSERT INTO t VALUES (1), (2)")
		return err
	}
	for name, tc := range map[string]struct {
		run  func(*sql.DB) error
		err  error
		want int
	}{
		"a write that succeeds": {func(db *sql.DB) error { return sqltx.Write(t.Context(), db, insert) }, nil, 2},
		"a write that fails": {func(db *sql.DB) error {
			return sqltx.Write(t.Context(), db, func(tx *sql.Tx) error { return errors.Join(insert(tx), errFailed) })
		}, errFailed, 0},
		"a read that writes": {func(db *sql.DB) error { return sqltx.Read(t.Context(), db, insert) }, nil, 0},
		"a read that fails":  {func(db *sql.DB) error { return sqltx.Read(t.Context(), db, func(*sql.Tx) error { return errFailed }) }, errFailed, 0},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			db := sqlitetest.Empty.Open(t)
			if _, err := db.Exec("CREATE TABLE t (n INTEGER)"); err != nil {
				t.Fatal(err)
			}
			if err := tc.run(db); !errors.Is(err, tc.err) {
				t.Fatalf("the unit of work = %v, want %v", err, tc.err)
			}
			if n, err := rows(db); err != nil || n != tc.want {
				t.Errorf("t holds %d rows, %v; want %d", n, err, tc.want)
			}
		})
	}
}

// Open migrates the file through the writer, so the readers see what the migration made, and counts what it applied.
// Close, and an Open whose migration fails, close both handles.
func TestOpenMigratesTheFileOrClosesBothHandles(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		migration string
		applied   int // none when the migration fails
	}{
		"a migration that applies": {"CREATE TABLE t (n INTEGER); INSERT INTO t VALUES (1);", 1},
		"a migration that fails":   {"CREATE TABLE t (n INTEGER); SELECT nope FROM nowhere;", 0},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			path := filepath.Join(t.TempDir(), "test.db")
			writer, werr := sqlitetest.Mattn(t.Context(), path)
			readers, rerr := sqlitetest.Mattn(t.Context(), path)
			if err := errors.Join(werr, rerr); err != nil {
				t.Fatal(err)
			}
			f, applied, err := sqltx.Open(t.Context(), writer, readers,
				fstest.MapFS{"0001_t.sql": {Data: []byte(tc.migration)}}, migrate.Up)
			if (err == nil) != (tc.applied > 0) || applied != tc.applied {
				t.Fatalf("Open applied %d, %v; want %d", applied, err, tc.applied)
			}
			if err == nil {
				if n, err := rows(readers); err != nil || n != 1 {
					t.Errorf("the readers see %d rows of t, %v; want the migration's 1", n, err)
				}
				if err := f.Close(); err != nil {
					t.Fatal(err)
				}
			}
			if writer.PingContext(t.Context()) == nil || readers.PingContext(t.Context()) == nil {
				t.Error("a handle is still open")
			}
		})
	}
}
