package store

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"fmt"
	"net/url"
	"sync"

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

func open(path, query string) *sql.DB {
	return sql.OpenDB(connector((&url.URL{Scheme: "file", Path: path, RawQuery: query}).String()))
}

// Store is an open core.sqlite: one writer connection and a pool of WAL readers.
type Store struct {
	file *sqltx.File

	mu sync.Mutex
	// commit is closed by the next commit, and replaced.
	commit chan struct{}
}

// Open opens the core.sqlite at path, creating it if need be, and migrates it (sqltx.Open). WAL with
// synchronous=NORMAL keeps every commit through a process kill; secure_delete=on zeroes deleted text as its pages are
// freed, a long text's overflow pages and the search index's included, which FAST leaves on the freelist as they were.
// Deleted text still stays a while, as WAL keeps it: in the file, until the next checkpoint (SQLite's, at 1000 WAL
// pages, or Close's) writes the zeroed pages over it; and in the WAL, in the frame of every write to a page that held
// it, the write that put it there and any later one, such as a status change on its row, until SQLite writes over
// them or Close removes the WAL. The readers open the file read-only, once the writer has made it WAL.
func Open(ctx context.Context, path string) (*Store, error) {
	writer := open(path, fmt.Sprintf("_journal_mode=WAL&_synchronous=NORMAL&_foreign_keys=on&_secure_delete=on"+
		"&_txlock=immediate&_busy_timeout=%d", busyTimeout))
	readers := open(path, fmt.Sprintf("mode=ro&_query_only=on&_busy_timeout=%d", busyTimeout))
	readers.SetMaxOpenConns(readConns)
	readers.SetMaxIdleConns(readConns)
	file, _, err := sqltx.Open(ctx, writer, readers, Migrations)
	if err != nil {
		return nil, fmt.Errorf("migrate core.sqlite: %w", err)
	}
	return &Store{file: file, commit: make(chan struct{})}, nil
}

// Close closes the readers, then the writer, which checkpoints the WAL into the file.
func (s *Store) Close() error { return s.file.Close() }

// Write runs fn in a transaction on the writer and commits it, then wakes every observed query. Writes run one at a
// time. An error from fn rolls the transaction back, and Write returns it.
func (s *Store) Write(ctx context.Context, fn func(*coredb.Queries) error) error {
	if err := s.file.Write(ctx, func(tx *sql.Tx) error { return fn(coredb.New(tx)) }); err != nil {
		return err
	}
	s.mu.Lock()
	close(s.commit)
	s.commit = make(chan struct{})
	s.mu.Unlock()
	return nil
}

// Read runs fn in a read transaction on a WAL reader, so every query fn makes reads the same commit. It never waits
// for the writer.
func (s *Store) Read(ctx context.Context, fn func(*coredb.Queries) error) error {
	return s.file.Read(ctx, func(tx *sql.Tx) error { return fn(coredb.New(tx)) })
}

// NextCommit is closed when the next write commits: an observed query, or the memory windows (core/sync), waits on it.
func (s *Store) NextCommit() <-chan struct{} {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.commit
}
