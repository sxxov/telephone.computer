package store

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"net/url"

	"github.com/mattn/go-sqlite3"

	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/searchtext"
	"telephone.computer/shared/sqltx"
)

// readConns is how many reads run at once: the observed queries of the screens on show, and the core's own reads.
const readConns = 4

// busyTimeout bounds a wait for another process's lock on the file, in milliseconds: the notification extension's
// core shares it (RFC §5.8).
const busyTimeout = 5000

// sqliteDriver opens every connection to core.sqlite. It is mattn/go-sqlite3, the driver bridgev2 uses for the
// networks' files, so the process links one copy of SQLite (RFC §5.4). Each connection has searchtext_index, through
// which message_fts's triggers index text.
var sqliteDriver = &sqlite3.SQLiteDriver{ConnectHook: func(conn *sqlite3.SQLiteConn) error {
	return conn.RegisterFunc("searchtext_index", searchtext.IndexText, true)
}}

// connector opens connections to one file with sqliteDriver.
type connector string

func (c connector) Connect(context.Context) (driver.Conn, error) { return sqliteDriver.Open(string(c)) }

func (connector) Driver() driver.Driver { return sqliteDriver }

// connectorTo is the connector to the file at path with the query's parameters.
func connectorTo(path, query string) connector {
	return connector(sqliteURI(path, query))
}

func sqliteURI(path, query string) string {
	return (&url.URL{Scheme: "file", Path: path, RawQuery: query}).String()
}

func open(path, query string) *sql.DB { return sql.OpenDB(connectorTo(path, query)) }

// OpenNetwork opens a network's own SQLite file, whose connector tables may hold raw message bodies (a history sync's
// data), so secure_delete=on zeroes deleted rows as core.sqlite's writer does. The bridge owns its schema and closes it
// when it stops.
func OpenNetwork(path string) (*sql.DB, error) {
	return sql.Open("sqlite3", sqliteURI(path, fmt.Sprintf("_journal_mode=WAL&_foreign_keys=on&_secure_delete=on"+
		"&_txlock=immediate&_busy_timeout=%d", busyTimeout)))
}

// Store is an open core.sqlite: one writer connection and a pool of WAL readers.
type Store struct {
	file *sqltx.File
}

// Open opens the core.sqlite at path, creating it if need be, and migrates it (sqltx.Open). WAL with
// synchronous=NORMAL keeps every commit through a process kill; secure_delete=on zeroes deleted text as its pages are
// freed, a long text's overflow pages and the search index's included, which FAST leaves on the freelist as they were.
// WAL keeps deleted text a while even so: in the file, until a checkpoint writes the zeroed pages over it; and in the
// WAL, in the frame of every write to a page that held it, the write that put it there and any later one, such as a
// status change on its row, until SQLite writes over them. So a delete goes through Erase, whose checkpoint does both.
// The readers open the file read-only, once the writer has made it WAL.
func Open(ctx context.Context, path string) (*Store, error) {
	return openReadingThrough(ctx, path, func(c driver.Connector) driver.Connector { return c })
}

// openReadingThrough is Open whose readers connect through what through makes of their connector: a test's way to
// hold a reader's connect.
func openReadingThrough(ctx context.Context, path string,
	through func(driver.Connector) driver.Connector) (*Store, error) {
	writer := open(path, fmt.Sprintf("_journal_mode=WAL&_synchronous=NORMAL&_foreign_keys=on&_secure_delete=on"+
		"&_txlock=immediate&_busy_timeout=%d", busyTimeout))
	readers := sql.OpenDB(through(connectorTo(path, fmt.Sprintf("mode=ro&_query_only=on&_busy_timeout=%d",
		busyTimeout))))
	readers.SetMaxOpenConns(readConns)
	readers.SetMaxIdleConns(readConns)
	file, _, err := sqltx.Open(ctx, writer, readers, Migrations)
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

// ErrNotScrubbed is why Erase failed once its change had committed: the WAL was not truncated, as a reader or a writer
// held it past the busy timeout (sqltx.ErrCheckpointBusy) or ctx ended, so it may still hold what the change deleted.
// The change stands; the next Erase truncates the WAL, or the last connection's Close removes it.
var ErrNotScrubbed = errors.New("store: the delete stands, but the WAL may still hold what it deleted")

// Erase is Write for a change that deletes content, such as a message's text: it commits fn, then truncates the WAL
// (sqltx's Erase) before it wakes the observed queries, whose reads the checkpoint would wait for. By the time it
// returns the file holds the deleted content's pages zeroed, and no frame of a write of it stays in the WAL. An error
// from fn rolls the transaction back, and Erase returns it; one from the checkpoint wraps ErrNotScrubbed.
func (s *Store) Erase(ctx context.Context, fn func(*coredb.Queries) error) error {
	err := s.file.Erase(ctx, func(tx *sql.Tx) error { return fn(coredb.New(tx)) })
	if errors.Is(err, sqltx.ErrNotTruncated) {
		return fmt.Errorf("%w: %w", ErrNotScrubbed, err)
	}
	return err
}

// Read runs fn in a read transaction on a WAL reader, so every query fn makes reads the same commit. It never waits
// for the writer.
func (s *Store) Read(ctx context.Context, fn func(*coredb.Queries) error) error {
	return s.file.Read(ctx, func(tx *sql.Tx) error { return fn(coredb.New(tx)) })
}

// NextCommit is closed when the next write commits: an observed query, or the memory windows (core/sync), waits on it.
func (s *Store) NextCommit() <-chan struct{} { return s.file.NextCommit() }
