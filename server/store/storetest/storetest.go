// Package storetest builds the server's data directories for the tests of what reads and copies them: control.db and
// tenant files, opened as the server opens them (store.OpenControl, store.OpenTenant). A tenant file it writes holds a
// rows table of text rows, which Rows reads back.
package storetest

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"time"

	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
)

// Volume is a data directory to build.
type Volume struct {
	// Users have a tenant file each, holding one row: their id.
	Users []string
	// Deleted are the users the deletion log names.
	Deleted []string
	// Deferred is how many rows control.db's deferred table holds, each due at once.
	Deferred int
	// Dated, unless zero, is when every file was last written.
	Dated time.Time
}

// Build makes dir, which must exist, the data directory v describes.
func (v Volume) Build(ctx context.Context, dir string) error {
	control, err := store.OpenControl(ctx, filepath.Join(dir, store.ControlName))
	if err != nil {
		return err
	}
	q := controldb.New(control.Write)
	for i := range v.Deferred {
		err = errors.Join(err, q.ScheduleDeferred(ctx, controldb.ScheduleDeferredParams{
			Kind: "storetest", Key: strconv.Itoa(i), DueAt: 1, Payload: []byte{},
		}))
	}
	for _, user := range v.Deleted {
		err = errors.Join(err, q.LogDeletion(ctx, controldb.LogDeletionParams{UserID: user, DeletedAt: 1}))
	}
	err = errors.Join(err, control.Close(), os.MkdirAll(filepath.Join(dir, store.TenantsName), 0o700))
	for _, user := range v.Users {
		err = errors.Join(err, AddRow(ctx, store.TenantPath(dir, user), user))
	}
	if err != nil || v.Dated.IsZero() {
		return err
	}
	err = os.Chtimes(filepath.Join(dir, store.ControlName), v.Dated, v.Dated)
	for _, user := range v.Users {
		err = errors.Join(err, os.Chtimes(store.TenantPath(dir, user), v.Dated, v.Dated))
	}
	return err
}

// AddRow adds row to the tenant file at path, creating the file if need be.
func AddRow(ctx context.Context, path, row string) error {
	db, err := store.OpenTenant(ctx, path)
	if err != nil {
		return err
	}
	return errors.Join(AddRows(ctx, db.Write, row), db.Close())
}

// AddRows adds rows to the open tenant file db in one transaction, creating its rows table if need be.
func AddRows(ctx context.Context, db *sql.DB, rows ...string) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, "CREATE TABLE IF NOT EXISTS rows (row TEXT NOT NULL) STRICT")
	for _, row := range rows {
		if err == nil {
			_, err = tx.ExecContext(ctx, "INSERT INTO rows (row) VALUES (?)", row)
		}
	}
	if err != nil {
		return errors.Join(err, tx.Rollback())
	}
	return tx.Commit()
}

// Rows returns the rows of the tenant file at path, in the order they were added.
func Rows(ctx context.Context, path string) ([]string, error) {
	if _, err := os.Stat(path); err != nil {
		return nil, err
	}
	db, err := store.OpenTenant(ctx, path)
	if err != nil {
		return nil, err
	}
	found, err := db.Read.QueryContext(ctx, "SELECT row FROM rows ORDER BY rowid")
	if err != nil {
		return nil, errors.Join(err, db.Close())
	}
	var rows []string
	for found.Next() {
		var row string
		if err := found.Scan(&row); err != nil {
			return nil, errors.Join(err, found.Close(), db.Close())
		}
		rows = append(rows, row)
	}
	return rows, errors.Join(found.Err(), found.Close(), db.Close())
}
