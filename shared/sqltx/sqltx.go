// Package sqltx is one SQLite file as the core and the server open it (RFC §5.4, §7.2). A File is the file's one
// writer connection, which serializes every write to it, and a pool of read-only connections beside it. The file is
// in WAL mode, so a read answers from the last commit while a write transaction is open, instead of waiting for the
// writer. Each store opens the two handles with its own driver, DSN and pool limits, and Open migrates the file with
// Up before anything reads it: Up applies the file's numbered SQL files in order, once each, and records what it
// applied (RFC §8.2), so a failure fails the boot, before anything is served.
//
// A unit of work runs in one transaction (RFC §7.3: one transaction per unit of work, and no network call inside
// one). Write commits what its function wrote unless the function fails; Read gives its function one commit to read
// and keeps nothing it wrote.
package sqltx

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"io/fs"
	"sync"
)

// Connector connects to one file through a store's own driver, so the functions that driver registers reach only that
// store's connections: sql.OpenDB takes it where sql.Open would take a registered driver's name.
type Connector struct {
	DSN    string
	SQLite driver.Driver
}

// Connect opens a connection to the file.
func (c Connector) Connect(context.Context) (driver.Conn, error) { return c.SQLite.Open(c.DSN) }

// Driver is the store's driver.
func (c Connector) Driver() driver.Driver { return c.SQLite }

// File is one open SQLite file: its writer connection and its read pool.
type File struct {
	writer, readers *sql.DB

	mu sync.Mutex
	// commit is closed by the next commit, and replaced.
	commit chan struct{}
}

// Open takes the writer and the read pool of one SQLite file, which the caller has opened (sql.Open and sql.OpenDB
// connect only when used) with the writer's DSN making the file WAL. It sets the writer to one connection, migrates
// the file through it (Up) before anything reads it, and returns how many migrations it applied. On failure Open
// closes both handles.
func Open(ctx context.Context, writer, readers *sql.DB, migrations fs.FS) (*File, int, error) {
	writer.SetMaxOpenConns(1)
	applied, err := Up(ctx, writer, migrations)
	if err != nil {
		return nil, 0, errors.Join(err, readers.Close(), writer.Close())
	}
	return &File{writer: writer, readers: readers, commit: make(chan struct{})}, applied, nil
}

// Write runs fn in a transaction on the writer and commits it unless fn fails (Write): one unit of work, which waits
// for the writer's transaction before it. A commit closes the channel NextCommit gave out.
func (f *File) Write(ctx context.Context, fn func(*sql.Tx) error) error {
	if err := f.WriteQuiet(ctx, fn); err != nil {
		return err
	}
	f.committed()
	return nil
}

// WriteQuiet commits a representation-only change on the writer without waking observers.
func (f *File) WriteQuiet(ctx context.Context, fn func(*sql.Tx) error) error {
	return Write(ctx, f.writer, fn)
}

// committed closes the channel NextCommit gave out, after a commit, and hands out a new one.
func (f *File) committed() {
	f.mu.Lock()
	close(f.commit)
	f.commit = make(chan struct{})
	f.mu.Unlock()
}

// NextCommit is closed when the next Write or Erase commits. A reader that takes it before it reads, then waits on it, misses
// no commit after its read: the core's observed queries and memory windows, and the server's deferred ticker.
func (f *File) NextCommit() <-chan struct{} {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.commit
}

// Read runs fn in a read transaction on the read pool (Read), so every query fn makes reads the same commit. It never
// waits for the writer.
func (f *File) Read(ctx context.Context, fn func(*sql.Tx) error) error {
	return Read(ctx, f.readers, fn)
}

// ErrCheckpointBusy is why Checkpoint did not finish: a reader or a writer held the WAL past the busy timeout. What
// committed stands, and a later Checkpoint copies it.
var ErrCheckpointBusy = errors.New("sqltx: a reader or a writer held the WAL, so the checkpoint did not finish")

// Checkpoint copies every commit in the WAL into the file and truncates the WAL to nothing, on the writer
// (wal_checkpoint(TRUNCATE)), so no frame written before a later delete stays on disk beside the file. It waits for
// the writer's transaction before it, and for readers within the busy timeout; ErrCheckpointBusy if they outlast it.
func (f *File) Checkpoint(ctx context.Context) error {
	var busy, frames, copied int
	if err := f.writer.QueryRowContext(ctx, "PRAGMA wal_checkpoint(TRUNCATE)").Scan(&busy, &frames, &copied); err != nil {
		return err
	}
	if busy != 0 {
		return ErrCheckpointBusy
	}
	return nil
}

// ErrNotTruncated is why Erase failed once its change had committed: its Checkpoint did not finish, so the WAL may still
// hold what the change deleted. The change stands, and a later Checkpoint truncates the WAL.
var ErrNotTruncated = errors.New("sqltx: the change committed, but the WAL was not truncated")

// Erase is Write for a change that deletes content: it commits fn, then truncates the WAL (Checkpoint), so no frame
// of a write of what fn deleted stays on disk once it returns. Only then does it close the channel NextCommit gave
// out, so no reader it wakes holds the WAL the checkpoint waits for. An error from fn rolls the transaction back, and
// Erase returns it; one from the checkpoint wraps ErrNotTruncated.
func (f *File) Erase(ctx context.Context, fn func(*sql.Tx) error) error {
	if err := Write(ctx, f.writer, fn); err != nil {
		return err
	}
	err := f.Checkpoint(ctx)
	f.committed()
	if err != nil {
		return fmt.Errorf("%w: %w", ErrNotTruncated, err)
	}
	return nil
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
