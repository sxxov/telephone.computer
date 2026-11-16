package sqltx_test

import (
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"testing"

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
			f, applied, err := sqltx.Open(t.Context(), writer, readers, files("0001_t.sql", tc.migration))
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

// Erase commits its change and truncates the WAL, on a file opened as the stores open theirs but with no busy wait.
// A change that fails rolls back and is not ErrNotTruncated; one that
// commits while a reader holds the WAL stands, and Erase says the WAL was not truncated.
func TestEraseCommitsThenTruncatesTheWAL(t *testing.T) {
	t.Parallel()
	insert := func(tx *sql.Tx) error {
		_, err := tx.Exec("INSERT INTO t VALUES (1)")
		return err
	}
	for name, tc := range map[string]struct {
		change    func(*sql.Tx) error
		holdRead  bool
		err       error
		want      int
		truncated bool
	}{
		"a change that commits": {insert, false, nil, 1, true},
		"a change that fails": {func(tx *sql.Tx) error { return errors.Join(insert(tx), errFailed) },
			false, errFailed, 0, false},
		"a change while a reader holds the WAL": {insert, true, sqltx.ErrNotTruncated, 1, false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			path := filepath.Join(t.TempDir(), "test.db")
			writer, werr := sql.Open("sqlite3", "file:"+path+"?_journal_mode=WAL&_busy_timeout=0")
			readers, rerr := sql.Open("sqlite3", "file:"+path+"?mode=ro&_busy_timeout=0")
			if err := errors.Join(werr, rerr); err != nil {
				t.Fatal(err)
			}
			f, _, err := sqltx.Open(t.Context(), writer, readers, files("0001_t.sql", "CREATE TABLE t (n INTEGER);"))
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = f.Close() })
			if err := f.Write(t.Context(), func(tx *sql.Tx) error { _, err := tx.Exec("DELETE FROM t"); return err }); err != nil {
				t.Fatal(err)
			}
			if tc.holdRead {
				var n int
				tx, err := readers.BeginTx(t.Context(), nil)
				if err == nil {
					err = tx.QueryRow("SELECT count(*) FROM t").Scan(&n)
				}
				if err != nil {
					t.Fatal(err)
				}
				defer func() { _ = tx.Rollback() }()
			}
			err = f.Erase(t.Context(), tc.change)
			if !errors.Is(err, tc.err) || (tc.err == nil) != (err == nil) ||
				(tc.err != sqltx.ErrNotTruncated && errors.Is(err, sqltx.ErrNotTruncated)) {
				t.Fatalf("Erase = %v, want %v", err, tc.err)
			}
			if n, err := rows(readers); err != nil || n != tc.want {
				t.Errorf("t holds %d rows, %v; want %d", n, err, tc.want)
			}
			wal, err := os.Stat(path + "-wal")
			if err != nil {
				t.Fatal(err)
			}
			if (wal.Size() == 0) != tc.truncated {
				t.Errorf("the WAL holds %d bytes; want it truncated: %t", wal.Size(), tc.truncated)
			}
		})
	}
}
