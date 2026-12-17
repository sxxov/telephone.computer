// Package store is core.sqlite (RFC §5.4): the single truth for everything a screen shows. Its schema is the numbered
// SQL files here, which Open applies through shared/database; its queries are queries.sql, which sqlc types into gen/.
// One writer connection writes it and a pool of WAL readers reads it; observed queries answer with a snapshot, then
// keyed changes. The UI never opens the file.
package store

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"time"

	"github.com/mattn/go-sqlite3"

	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/database"
	"telephone.computer/shared/tokenizer"
)

// readConns is how many reads run at once: the observed queries of the screens on show, and the core's own reads.
const readConns = 4

// busyTimeout bounds a wait for another process's lock on the file, in milliseconds: the notification extension's
// core shares it (RFC §5.8).
const busyTimeout = 5000

// journalSizeLimit keeps no old frames when SQLite resets the WAL for reuse.
const journalSizeLimit = 0

// The reader and writer drivers use mattn/go-sqlite3, as bridgev2 does, so the process links one copy of SQLite.
var sqliteReader = &sqlite3.SQLiteDriver{ConnectHook: registerSearchText}

var sqliteWriter = &sqlite3.SQLiteDriver{ConnectHook: func(conn *sqlite3.SQLiteConn) error {
	if _, err := conn.Exec(fmt.Sprintf("PRAGMA journal_size_limit=%d", journalSizeLimit), nil); err != nil {
		return err
	}
	return registerSearchText(conn)
}}

// registerSearchText gives each connection the function message_fts's triggers use to index text.
func registerSearchText(conn *sqlite3.SQLiteConn) error {
	if err := conn.RegisterFunc("searchtext_index", tokenizer.IndexText7, true); err != nil {
		return err
	}
	return conn.RegisterFunc("searchtext_index_as", tokenizer.IndexTextAs, true)
}

func makeConnector(sqlite *sqlite3.SQLiteDriver, path, query string) database.Connector {
	return database.Connector{DSN: formatSQLiteURI(path, query), SQLite: sqlite}
}

// formatSQLiteURI names the file at path as a SQLite URI. A relative path omits the authority, so its first folder is
// read as a folder of the working directory, not as a host SQLite refuses.
func formatSQLiteURI(path, query string) string {
	return (&url.URL{Scheme: "file", Path: path, RawQuery: query, OmitHost: !filepath.IsAbs(path)}).String()
}

// OpenNetwork opens a network's own SQLite file, whose connector tables may hold raw message bodies (a history sync's
// data), so secure_delete=on zeroes deleted rows as core.sqlite's writer does. The bridge owns its schema and closes it
// when it stops.
func OpenNetwork(path string) (*sql.DB, error) {
	return sql.Open("sqlite3", formatSQLiteURI(path, fmt.Sprintf("_journal_mode=WAL&_foreign_keys=on&_secure_delete=on"+
		"&_txlock=immediate&_busy_timeout=%d", busyTimeout)))
}

// CheckpointNetworkWAL removes the frames left by erasing account data in the network file.
func CheckpointNetworkWAL(ctx context.Context, db *sql.DB) error {
	if err := database.CheckpointWAL(ctx, db); err != nil {
		return fmt.Errorf("%w: network WAL: %w", ErrNotScrubbed, err)
	}
	return nil
}

// releasePoll is how often AwaitNetworkReleased looks again: database/sql tells no one when a connection closes.
const releasePoll = time.Millisecond

// AwaitNetworkReleased returns once db, a closed handle OpenNetwork opened, holds no connection to its file.
// database/sql's Close leaves a connection that is in use or still connecting open until its query returns. Such a
// connection stays on the file it opened, but SQLite finds the WAL and its index by the file's name. If the file is
// removed and a new one takes the path, the old connection's first read makes a second index for the new file's -shm
// in this process. SQLite cannot see this process's own locks on it, so it truncates the -shm under the new file's
// mapping, and the new file's next access dies of SIGBUS.
func AwaitNetworkReleased(db *sql.DB) {
	for db.Stats().OpenConnections > 0 {
		time.Sleep(releasePoll)
	}
}

// RemoveNetwork removes the network file OpenNetwork opened at path whole, with its WAL and shared memory: the one way
// to drop rows its connector never deletes, such as bridgev2's ghosts. Its handle must be closed and released first
// (AwaitNetworkReleased). A file already gone is no error.
func RemoveNetwork(path string) error {
	var err error
	for _, file := range []string{path, path + "-wal", path + "-shm"} {
		if removed := os.Remove(file); !errors.Is(removed, fs.ErrNotExist) {
			err = errors.Join(err, removed)
		}
	}
	return err
}

// Store is an open core.sqlite: one writer connection and a pool of WAL readers.
type Store struct {
	file *database.File
}

// Open opens the core.sqlite at path, creating it if need be, and migrates it (database.Open). WAL with
// synchronous=NORMAL keeps every commit through a process kill; secure_delete=on zeroes deleted text as its pages are
// freed, a long text's overflow pages and the search index's included, which FAST leaves on the freelist as they were.
// WAL keeps deleted text a while even so: in the file, until a checkpoint writes the zeroed pages over it; and in the
// WAL, in the frame of every write to a page that held it, the write that put it there and any later one, such as a
// status change on its row, until SQLite writes over them. So a delete goes through Erase, whose checkpoint does both.
// The readers open the file read-only, once the writer has made it WAL. Open settles no send: a second process may
// open the file while the first dispatches (ReconcileOutbox).
func Open(ctx context.Context, path string) (*Store, error) {
	return openReadingThrough(ctx, path, func(c driver.Connector) driver.Connector { return c })
}

// openReadingThrough is Open whose readers connect through what through makes of their connector: a test's way to
// hold a reader's connect.
func openReadingThrough(ctx context.Context, path string,
	through func(driver.Connector) driver.Connector) (*Store, error) {
	return openCoreFile(ctx, path, sqliteWriter, through, Migrations)
}

func openCoreFile(ctx context.Context, path string, writerDriver *sqlite3.SQLiteDriver,
	through func(driver.Connector) driver.Connector, migrations fs.FS,
) (*Store, error) {
	writer := sql.OpenDB(makeConnector(writerDriver, path, fmt.Sprintf("_journal_mode=WAL&_synchronous=NORMAL"+
		"&_foreign_keys=on&_secure_delete=on&_txlock=immediate&_busy_timeout=%d", busyTimeout)))
	readers := sql.OpenDB(through(makeConnector(sqliteReader, path,
		fmt.Sprintf("mode=ro&_query_only=on&_busy_timeout=%d", busyTimeout))))
	readers.SetMaxOpenConns(readConns)
	readers.SetMaxIdleConns(readConns)
	file, _, err := database.Open(ctx, writer, readers, migrations)
	if err != nil {
		return nil, fmt.Errorf("migrate core.sqlite: %w", err)
	}
	return &Store{file: file}, nil
}

// Close closes the readers, then the writer, which checkpoints the WAL into the file.
func (s *Store) Close() error { return s.file.Close() }

// Write runs fn in a transaction on the writer and commits it, then wakes every observed query. Writes run one at a
// time. An error from fn rolls the transaction back, and Write returns it.
func (s *Store) Write(ctx context.Context, fn func(*coredb.Queries) error) error {
	return s.file.Write(ctx, func(tx *sql.Tx) error { return fn(coredb.New(tx)) })
}

// FindAccountLogin returns the login id of the network's account row that accountKey names (canon.FindAccountID), or
// "" if none does.
func (s *Store) FindAccountLogin(ctx context.Context, network, accountKey string) (string, error) {
	logins, err := s.ListAccountLogins(ctx, network)
	found, _ := canon.FindAccountID(network, accountKey, slices.Values(logins))
	return found, err
}

// ListAccountLogins returns the login id of each of the network's account rows.
func (s *Store) ListAccountLogins(ctx context.Context, network string) ([]string, error) {
	var logins []string
	err := s.Read(ctx, func(q *coredb.Queries) (err error) {
		logins, err = q.ListAccountLogins(ctx, network)
		return err
	})
	return logins, err
}

// DeleteAccount removes an unlinked account's row, its chats and messages, and the people no other account's chats
// name, then truncates the WAL.
func (s *Store) DeleteAccount(ctx context.Context, network, loginID string) error {
	return s.Erase(ctx, func(q *coredb.Queries) error {
		if err := q.DeleteAccount(ctx, coredb.DeleteAccountParams{Network: network, LoginID: loginID}); err != nil {
			return err
		}
		return q.DeleteUnusedPeople(ctx, network)
	})
}

// ErrNotScrubbed is why Erase failed once its change had committed: the WAL was not truncated, as a reader or a writer
// held it past the busy timeout (database.ErrCheckpointBusy) or ctx ended, so it may still hold what the change
// deleted. The change stands; the next Erase truncates the WAL, or the last connection's Close removes it.
var ErrNotScrubbed = errors.New("store: the delete stands, but the WAL may still hold what it deleted")

// Erase is Write for a change that deletes content, such as a message's text: it commits fn, then truncates the WAL
// (database's Erase) before it wakes the observed queries, whose reads the checkpoint would wait for. By the time it
// returns the file holds the deleted content's pages zeroed, and no frame of a write of it stays in the WAL. An error
// from fn rolls the transaction back, and Erase returns it; one from the checkpoint wraps ErrNotScrubbed.
func (s *Store) Erase(ctx context.Context, fn func(*coredb.Queries) error) error {
	return s.WriteOrErase(ctx, func(q *coredb.Queries) (bool, error) { return true, fn(q) })
}

// WriteOrErase is Write for a change that learns only as it runs whether it deletes content (database's
// WriteOrErase): fn reports whether it deleted any, and if it did, the WAL is truncated as Erase truncates it. An
// error from the checkpoint wraps ErrNotScrubbed.
func (s *Store) WriteOrErase(ctx context.Context, fn func(*coredb.Queries) (bool, error)) error {
	err := s.file.WriteOrErase(ctx, func(tx *sql.Tx) (bool, error) { return fn(coredb.New(tx)) })
	if errors.Is(err, database.ErrNotTruncated) {
		return fmt.Errorf("%w: %w", ErrNotScrubbed, err)
	}
	return err
}

// Read runs fn in a read transaction on a WAL reader, so every query fn makes reads the same commit. It never waits
// for the writer.
func (s *Store) Read(ctx context.Context, fn func(*coredb.Queries) error) error {
	return s.file.Read(ctx, func(tx *sql.Tx) error { return fn(coredb.New(tx)) })
}

// WaitNextCommit returns a channel closed when the next write commits: an observed query, or the memory windows
// (core/sync), waits on it.
func (s *Store) WaitNextCommit() <-chan struct{} { return s.file.WaitNextCommit() }
