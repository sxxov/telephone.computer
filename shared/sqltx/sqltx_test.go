package sqltx_test

import (
	"database/sql"
	"errors"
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
