package store

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"net/url"
	"sync"

	"github.com/mattn/go-sqlite3"

	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/migrate"
	"telephone.computer/shared/searchtext"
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
	writer, readers *sql.DB

	mu sync.Mutex
	// commit is closed by the next commit, and replaced.
	commit chan struct{}
}

// Open opens the core.sqlite at path, creating it if need be, and migrates it. WAL with synchronous=NORMAL keeps every
// commit through a process kill; secure_delete=FAST zeroes deleted text where that costs no extra write.
func Open(ctx context.Context, path string) (*Store, error) {
	writer := open(path, fmt.Sprintf("_journal_mode=WAL&_synchronous=NORMAL&_foreign_keys=on&_secure_delete=fast"+
		"&_txlock=immediate&_busy_timeout=%d", busyTimeout))
	writer.SetMaxOpenConns(1)
	if _, err := migrate.Up(ctx, writer, Migrations); err != nil {
		return nil, errors.Join(fmt.Errorf("migrate core.sqlite: %w", err), writer.Close())
	}
	// The readers open the file the writer made a WAL database, read-only.
	readers := open(path, fmt.Sprintf("mode=ro&_query_only=on&_busy_timeout=%d", busyTimeout))
	readers.SetMaxOpenConns(readConns)
	readers.SetMaxIdleConns(readConns)
	return &Store{writer: writer, readers: readers, commit: make(chan struct{})}, nil
}

// Close closes the readers, then the writer, which checkpoints the WAL into the file.
func (s *Store) Close() error {
	return errors.Join(s.readers.Close(), s.writer.Close())
}

// Write runs fn in a transaction on the writer and commits it, then wakes every observed query. Writes run one at a
// time. An error from fn rolls the transaction back, and Write returns it.
func (s *Store) Write(ctx context.Context, fn func(*coredb.Queries) error) (err error) {
	tx, err := s.writer.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() {
		if rollback := tx.Rollback(); err != nil && !errors.Is(rollback, sql.ErrTxDone) {
			err = errors.Join(err, rollback)
		}
	}()
	if err := fn(coredb.New(tx)); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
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
func (s *Store) Read(ctx context.Context, fn func(*coredb.Queries) error) (err error) {
	tx, err := s.readers.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, tx.Rollback()) }()
	return fn(coredb.New(tx))
}

// nextCommit is closed when the next write commits.
func (s *Store) nextCommit() <-chan struct{} {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.commit
}
