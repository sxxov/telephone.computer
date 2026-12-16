package database_test

import (
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"telephone.computer/shared/database"
	"telephone.computer/shared/harness/templates"
)

var errFailed = errors.New("the unit of work failed")

func countRows(db *sql.DB) (int, error) {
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
		"a write that succeeds": {func(db *sql.DB) error { return database.Write(t.Context(), db, insert) }, nil, 2},
		"a write that fails": {func(db *sql.DB) error {
			return database.Write(t.Context(), db, func(tx *sql.Tx) error { return errors.Join(insert(tx), errFailed) })
		}, errFailed, 0},
		"a read that writes": {func(db *sql.DB) error { return database.Read(t.Context(), db, insert) }, nil, 0},
		"a read that fails": {func(db *sql.DB) error {
			return database.Read(t.Context(), db, func(*sql.Tx) error { return errFailed })
		}, errFailed, 0},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			db := templates.Empty.Open(t)
			if _, err := db.Exec("CREATE TABLE t (n INTEGER)"); err != nil {
				t.Fatal(err)
			}
			if err := tc.run(db); !errors.Is(err, tc.err) {
				t.Fatalf("the unit of work = %v, want %v", err, tc.err)
			}
			if n, err := countRows(db); err != nil || n != tc.want {
				t.Errorf("t holds %d rows, %v; want %d", n, err, tc.want)
			}
		})
	}
}

// The channel WaitNextCommit gives out closes at the next commit, and only then: a write that fails, or a read, leaves
// it open. Each commit hands out a new one.
func TestWaitNextCommitClosesAtTheNextCommitOnly(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "test.db")
	writer, werr := templates.OpenMattn(t.Context(), path)
	readers, rerr := templates.OpenMattn(t.Context(), path)
	if err := errors.Join(werr, rerr); err != nil {
		t.Fatal(err)
	}
	f, _, err := database.Open(t.Context(), writer, readers, buildFiles("0001_t.sql", "CREATE TABLE t (n INTEGER);"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = f.Close() })
	insert := func(tx *sql.Tx) error {
		_, err := tx.Exec("INSERT INTO t VALUES (1)")
		return err
	}
	closed := func(c <-chan struct{}) bool {
		select {
		case <-c:
			return true
		default:
			return false
		}
	}
	commit := f.WaitNextCommit()
	failed := f.Write(t.Context(), func(tx *sql.Tx) error { return errors.Join(insert(tx), errFailed) })
	if err := f.Read(t.Context(), insert); !errors.Is(failed, errFailed) || err != nil || closed(commit) {
		t.Fatalf("after a failed write (%v) and a read (%v), the channel is closed: %t", failed, err, closed(commit))
	}
	if err := f.Write(t.Context(), insert); err != nil || !closed(commit) {
		t.Fatalf("after a commit (%v), the channel is open", err)
	}
	if closed(f.WaitNextCommit()) {
		t.Error("the channel after the commit is already closed")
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
			writer, werr := templates.OpenMattn(t.Context(), path)
			readers, rerr := templates.OpenMattn(t.Context(), path)
			if err := errors.Join(werr, rerr); err != nil {
				t.Fatal(err)
			}
			f, applied, err := database.Open(t.Context(), writer, readers, buildFiles("0001_t.sql", tc.migration))
			if (err == nil) != (tc.applied > 0) || applied != tc.applied {
				t.Fatalf("Open applied %d, %v; want %d", applied, err, tc.applied)
			}
			if err == nil {
				if n, err := countRows(readers); err != nil || n != 1 {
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

// Erase commits its change and truncates the WAL, on a file opened as the stores open theirs but with no busy wait,
// and only then closes the channel WaitNextCommit gave out: a reader it wakes finds the WAL truncated already. A change
// that fails rolls back, is not ErrNotTruncated and leaves the channel open; one that commits while a reader holds the
// WAL stands, Erase says the WAL was not truncated, and the channel closes all the same.
func TestEraseCommitsThenTruncatesTheWAL(t *testing.T) {
	t.Parallel()
	insert := func(tx *sql.Tx) error {
		_, err := tx.Exec("INSERT INTO t VALUES (1)")
		return err
	}
	for name, tc := range map[string]struct {
		change   func(*sql.Tx) error
		holdRead bool
		err      error
	}{
		"a change that commits": {insert, false, nil},
		"a change that fails": {func(tx *sql.Tx) error { return errors.Join(insert(tx), errFailed) },
			false, errFailed},
		"a change while a reader holds the WAL": {insert, true, database.ErrNotTruncated},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			committed, truncated := !errors.Is(tc.err, errFailed), tc.err == nil
			path := filepath.Join(t.TempDir(), "test.db")
			writer, werr := sql.Open("sqlite3", "file:"+path+"?_journal_mode=WAL&_busy_timeout=0")
			readers, rerr := sql.Open("sqlite3", "file:"+path+"?mode=ro&_busy_timeout=0")
			if err := errors.Join(werr, rerr); err != nil {
				t.Fatal(err)
			}
			f, _, err := database.Open(t.Context(), writer, readers, buildFiles("0001_t.sql", "CREATE TABLE t (n INTEGER);"))
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = f.Close() })
			walSize := func() int { wal, _ := os.ReadFile(path + "-wal"); return len(wal) }
			if err := f.Write(t.Context(), func(tx *sql.Tx) error { _, err := tx.Exec("DELETE FROM t"); return err }); err != nil {
				t.Fatal(err)
			}
			if tc.holdRead {
				tx, err := readers.BeginTx(t.Context(), nil)
				if err == nil {
					err = tx.QueryRow("SELECT count(*) FROM t").Scan(new(int))
				}
				if err != nil {
					t.Fatal(err)
				}
				defer func() { _ = tx.Rollback() }()
			}
			commit, woke := f.WaitNextCommit(), make(chan int, 1)
			go func() {
				select {
				case <-commit:
					woke <- walSize()
				case <-t.Context().Done():
				}
			}()
			err = f.Erase(t.Context(), tc.change)
			if !errors.Is(err, tc.err) || (tc.err == nil) != (err == nil) ||
				errors.Is(err, database.ErrNotTruncated) != (committed && !truncated) {
				t.Fatalf("Erase = %v, want %v", err, tc.err)
			}
			if n, err := countRows(readers); err != nil || (n == 1) != committed {
				t.Errorf("t holds %d rows, %v; want the change committed: %t", n, err, committed)
			}
			if size := walSize(); (size == 0) != truncated {
				t.Errorf("the WAL holds %d bytes; want it truncated: %t", size, truncated)
			}
			select {
			case <-commit:
				if size := <-woke; !committed || (truncated && size != 0) {
					t.Errorf("a reader woke (the change committed: %t) while the WAL held %d bytes", committed, size)
				}
			default:
				if committed {
					t.Error("Erase returned with the channel still open")
				}
			}
		})
	}
}

// WriteOrErase truncates the WAL only when its change reports that it deleted content, and commits the change either
// way: a change that deletes nothing leaves the WAL as a Write does.
func TestWriteOrEraseTruncatesOnlyWhenTheChangeDeleted(t *testing.T) {
	t.Parallel()
	for name, erased := range map[string]bool{"a change that deleted": true, "a change that deleted nothing": false} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			path := filepath.Join(t.TempDir(), "test.db")
			writer, werr := sql.Open("sqlite3", "file:"+path+"?_journal_mode=WAL&_busy_timeout=0")
			readers, rerr := sql.Open("sqlite3", "file:"+path+"?mode=ro&_busy_timeout=0")
			if err := errors.Join(werr, rerr); err != nil {
				t.Fatal(err)
			}
			f, _, err := database.Open(t.Context(), writer, readers, buildFiles("0001_t.sql", "CREATE TABLE t (n INTEGER);"))
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if err := f.Close(); err != nil {
					t.Error(err)
				}
			})
			if err := f.WriteOrErase(t.Context(), func(tx *sql.Tx) (bool, error) {
				_, err := tx.Exec("INSERT INTO t VALUES (1)")
				return erased, err
			}); err != nil {
				t.Fatal(err)
			}
			if n, err := countRows(readers); err != nil || n != 1 {
				t.Errorf("t holds %d rows, %v; want the change committed", n, err)
			}
			if wal, _ := os.ReadFile(path + "-wal"); (len(wal) == 0) != erased {
				t.Errorf("the WAL holds %d bytes; want it truncated: %t", len(wal), erased)
			}
		})
	}
}
