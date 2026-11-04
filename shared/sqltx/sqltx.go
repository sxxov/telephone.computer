// Package sqltx is one SQLite file as the core and the server open it (RFC §5.4, §7.2). A File is the file's one
// writer connection, which serializes every write to it, and a pool of read-only connections beside it. The file is
// in WAL mode, so a read answers from the last commit while a write transaction is open, instead of waiting for the
// writer. Each store opens the two handles with its own driver, DSN and pool limits, and Open migrates the file
// before anything reads it.
//
// A unit of work runs in one transaction (RFC §7.3: one transaction per unit of work, and no network call inside
// one). Write commits what its function wrote unless the function fails; Read gives its function one commit to read
// and keeps nothing it wrote.
package sqltx

import (
	"context"
	"database/sql"
	"errors"
	"io/fs"
)

// File is one open SQLite file: its writer connection and its read pool.
type File struct {
	writer, readers *sql.DB
}

// Open takes the writer and the read pool of one SQLite file, which the caller has opened (sql.Open and sql.OpenDB
// connect only when used) with the writer's DSN making the file WAL. It sets the writer to one connection, migrates
// the file through it with up and migrations before anything reads it, and returns how many migrations up applied.
// up is shared/migrate's Up, which runs each migration through Write, so this package cannot call it itself. On
// failure Open closes both handles.
func Open(ctx context.Context, writer, readers *sql.DB, migrations fs.FS,
	up func(context.Context, *sql.DB, fs.FS) (int, error),
) (*File, int, error) {
	writer.SetMaxOpenConns(1)
	applied, err := up(ctx, writer, migrations)
	if err != nil {
		return nil, 0, errors.Join(err, readers.Close(), writer.Close())
	}
	return &File{writer: writer, readers: readers}, applied, nil
}

// Write runs fn in a transaction on the writer and commits it unless fn fails (Write): one unit of work, which waits
// for the writer's transaction before it.
func (f *File) Write(ctx context.Context, fn func(*sql.Tx) error) error {
	return Write(ctx, f.writer, fn)
}

// Read runs fn in a read transaction on the read pool (Read), so every query fn makes reads the same commit. It never
// waits for the writer.
func (f *File) Read(ctx context.Context, fn func(*sql.Tx) error) error {
	return Read(ctx, f.readers, fn)
}

// Close closes the readers, then the writer, whose close checkpoints the WAL into the file.
func (f *File) Close() error { return errors.Join(f.readers.Close(), f.writer.Close()) }

// Write runs fn in a transaction on db and commits it. An error from fn rolls the transaction back, and Write returns
// it, joined with the rollback's own error should that fail too.
func Write(ctx context.Context, db *sql.DB, fn func(*sql.Tx) error) (err error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() {
		if rollback := tx.Rollback(); err != nil && !errors.Is(rollback, sql.ErrTxDone) {
			err = errors.Join(err, rollback)
		}
	}()
	if err := fn(tx); err != nil {
		return err
	}
	return tx.Commit()
}

// Read runs fn in a transaction on db, which it then rolls back: every query fn makes reads the same commit.
func Read(ctx context.Context, db *sql.DB, fn func(*sql.Tx) error) (err error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, tx.Rollback()) }()
	return fn(tx)
}
