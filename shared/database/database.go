// Package database is one SQLite file as the core and the server open it (RFC §5.4, §7.2). A File is the file's one
// writer connection, which serializes every write to it, and a pool of read-only connections beside it. The file is
// in WAL mode, so a read answers from the last commit while a write transaction is open, instead of waiting for the
// writer. Each store opens the two handles with its own driver, DSN and pool limits, and Open migrates the file
// before anything reads it, so a failed migration (RFC §8.2) fails the boot, before anything is served.
//
// A unit of work runs in one transaction (RFC §7.3: one transaction per unit of work, and no network call inside
// one). Write commits what its function wrote unless the function fails; Read gives its function one commit to read
// and keeps nothing it wrote.
package database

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

func (c Connector) Connect(context.Context) (driver.Conn, error) { return c.SQLite.Open(c.DSN) }

func (c Connector) Driver() driver.Driver { return c.SQLite }

// File is one open SQLite file: its writer connection and its read pool.
type File struct {
	writer, readers *sql.DB

	mu         sync.Mutex
	nextCommit chan struct{}
}

// Open takes the writer and the read pool of one SQLite file, which the caller has opened (sql.Open and sql.OpenDB
// connect only when used) with the writer's DSN making the file WAL. It sets the writer to one connection, migrates
// the file through it before anything reads it, and returns how many migrations it applied. On failure Open closes
// both handles.
func Open(ctx context.Context, writer, readers *sql.DB, migrations fs.FS) (*File, int, error) {
	writer.SetMaxOpenConns(1)
	applied, err := Migrate(ctx, writer, migrations)
	if err != nil {
		return nil, 0, errors.Join(err, readers.Close(), writer.Close())
	}
	return &File{writer: writer, readers: readers, nextCommit: make(chan struct{})}, applied, nil
}

// Write runs fn in a transaction on the writer and commits it unless fn fails: one unit of work, which waits for the
// writer's transaction before it. A commit closes the channel WaitNextCommit gave out.
func (f *File) Write(ctx context.Context, fn func(*sql.Tx) error) error {
	if err := f.WriteQuiet(ctx, fn); err != nil {
		return err
	}
	f.markCommitted()
	return nil
}

// WriteQuiet commits a change no WaitNextCommit reader needs to see, such as a search rebuild's step or a usage row,
// on the writer without waking observers.
func (f *File) WriteQuiet(ctx context.Context, fn func(*sql.Tx) error) error {
	return Write(ctx, f.writer, fn)
}

func (f *File) markCommitted() {
	f.mu.Lock()
	close(f.nextCommit)
	f.nextCommit = make(chan struct{})
	f.mu.Unlock()
}

// WaitNextCommit returns a channel closed when the next Write or Erase commits. A reader that takes it before it
// reads, then waits on it, misses no commit after its read: the core's observed queries and memory windows, and the
// server's deferred ticker.
func (f *File) WaitNextCommit() <-chan struct{} {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.nextCommit
}

// Read runs fn in a read transaction on the read pool, so every query fn makes reads the same commit. It never waits
// for the writer.
func (f *File) Read(ctx context.Context, fn func(*sql.Tx) error) error {
	return Read(ctx, f.readers, fn)
}

// ErrCheckpointBusy is why CheckpointWAL did not finish: a reader or a writer held the WAL past the busy timeout. What
// committed stands, and a later checkpoint copies it.
var ErrCheckpointBusy = errors.New("database: a reader or a writer held the WAL, so the checkpoint did not finish")

// Checkpoint copies every commit in the WAL into the file and truncates the WAL to nothing, on the writer
// (CheckpointWAL), so no frame written before a later delete stays on disk beside the file.
func (f *File) Checkpoint(ctx context.Context) error {
	return CheckpointWAL(ctx, f.writer)
}

// CheckpointWAL checkpoints a SQLite WAL into its database and truncates it. If a reader or writer outlasts the
// connection's busy timeout, it returns ErrCheckpointBusy.
func CheckpointWAL(ctx context.Context, db *sql.DB) error {
	var busy, frames, copied int
	if err := db.QueryRowContext(ctx, "PRAGMA wal_checkpoint(TRUNCATE)").Scan(&busy, &frames, &copied); err != nil {
		return err
	}
	if busy != 0 {
		return ErrCheckpointBusy
	}
	return nil
}

// ErrNotTruncated is why Erase failed once its change had committed: its Checkpoint did not finish, so the WAL may
// still hold what the change deleted. The change stands, and a later Checkpoint truncates the WAL.
var ErrNotTruncated = errors.New("database: the change committed, but the WAL was not truncated")

// Erase is Write for a change that deletes content: it commits fn, then truncates the WAL (Checkpoint), so no frame
// of a write of what fn deleted stays on disk once it returns. Only then does it close the channel WaitNextCommit gave
// out, so no reader it wakes holds the WAL the checkpoint waits for. An error from fn rolls the transaction back, and
// Erase returns it; one from the checkpoint wraps ErrNotTruncated.
func (f *File) Erase(ctx context.Context, fn func(*sql.Tx) error) error {
	return f.WriteOrErase(ctx, func(tx *sql.Tx) (bool, error) { return true, fn(tx) })
}

// WriteOrErase is Write for a change that learns only as it runs whether it deletes content, such as a drop of what a
// newer state no longer lists: fn reports whether it deleted any, and if it did, the WAL is truncated as Erase
// truncates it. The decision is made inside the transaction because a read before it could be made wrong by a commit
// between the two, and the WAL would keep what the change deleted. An error from fn rolls the transaction back, and
// WriteOrErase returns it; one from the checkpoint wraps ErrNotTruncated.
func (f *File) WriteOrErase(ctx context.Context, fn func(*sql.Tx) (bool, error)) error {
	var erased bool
	if err := Write(ctx, f.writer, func(tx *sql.Tx) (err error) {
		erased, err = fn(tx)
		return err
	}); err != nil {
		return err
	}
	var err error
	if erased {
		err = f.Checkpoint(ctx)
	}
	f.markCommitted()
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
