// Package dbutil is a stub of go.mau.fi/util/dbutil's shape: the handle every upstream database is opened through.
package dbutil

import (
	"context"
	"database/sql"
)

type Database struct {
	RawDB *sql.DB
	Owner string
}

func NewWithDialect(uri, dialect string) (*Database, error) { return nil, nil }
func (db *Database) Exec(ctx context.Context, query string, args ...any) (sql.Result, error) {
	return nil, nil
}
func (db *Database) QueryRow(ctx context.Context, query string, args ...any) *sql.Row { return nil }
func (db *Database) Upgrade(ctx context.Context) error                                { return nil }
func (db *Database) Close() error                                                     { return nil }
