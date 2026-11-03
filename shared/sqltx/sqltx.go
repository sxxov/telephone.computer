// Package sqltx runs a unit of work in one SQLite transaction, the same way in the core and the server (RFC §7.3: one
// transaction per unit of work, and no network call inside one). Write commits what its function wrote unless the
// function fails; Read gives its function one commit to read and keeps nothing it wrote.
package sqltx

import (
	"context"
	"database/sql"
	"errors"
)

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
