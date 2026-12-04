// Package disk builds volumes with the same file layout and openers the server uses.
package disk

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"time"

	serverv1 "telephone.computer/server/gen/server/v1"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/database"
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
	control, err := store.OpenControl(ctx, filepath.Join(dir, store.ControlFile))
	if err != nil {
		return err
	}
	err = control.Write(ctx, func(tx *sql.Tx) (err error) {
		q := controldb.New(tx)
		for i := range v.Deferred {
			err = errors.Join(err, q.ScheduleDeferred(ctx, controldb.ScheduleDeferredParams{
				Kind: serverv1.DeferredKind_DEFERRED_KIND_DOORBELL, Key: strconv.Itoa(i), DueAt: 1, Payload: []byte{},
			}))
		}
		for _, user := range v.Deleted {
			err = errors.Join(err, q.LogDeletion(ctx, controldb.LogDeletionParams{UserID: user, DeletedAt: 1}))
		}
		return err
	})
	err = errors.Join(err, control.Close(), os.MkdirAll(filepath.Join(dir, store.TenantFiles), 0o700))
	for _, user := range v.Users {
		err = errors.Join(err, AddRow(ctx, store.FormatTenantFilePath(dir, user), user))
	}
	if err != nil || v.Dated.IsZero() {
		return err
	}
	err = os.Chtimes(filepath.Join(dir, store.ControlFile), v.Dated, v.Dated)
	for _, user := range v.Users {
		err = errors.Join(err, os.Chtimes(store.FormatTenantFilePath(dir, user), v.Dated, v.Dated))
	}
	return err
}

// AddRow adds row to the tenant file at path, creating the file if need be.
func AddRow(ctx context.Context, path, row string) error {
	db, err := store.OpenTenant(ctx, path)
	if err != nil {
		return err
	}
	return errors.Join(AddRows(ctx, db, row), db.Close())
}

// AddRows adds rows to the open tenant file f in one transaction, creating its rows table if need be.
func AddRows(ctx context.Context, f *database.File, rows ...string) error {
	return f.Write(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, "CREATE TABLE IF NOT EXISTS rows (row TEXT NOT NULL) STRICT")
		for _, row := range rows {
			if err == nil {
				_, err = tx.ExecContext(ctx, "INSERT INTO rows (row) VALUES (?)", row)
			}
		}
		return err
	})
}

// ReadRows returns the rows of the tenant file at path, in the order they were added.
func ReadRows(ctx context.Context, path string) ([]string, error) {
	if _, err := os.Stat(path); err != nil {
		return nil, err
	}
	db, err := store.OpenTenant(ctx, path)
	if err != nil {
		return nil, err
	}
	var rows []string
	err = db.Read(ctx, func(tx *sql.Tx) error {
		found, err := tx.QueryContext(ctx, "SELECT row FROM rows ORDER BY rowid")
		if err != nil {
			return err
		}
		for found.Next() {
			var row string
			if err := found.Scan(&row); err != nil {
				return errors.Join(err, found.Close())
			}
			rows = append(rows, row)
		}
		return errors.Join(found.Err(), found.Close())
	})
	return rows, errors.Join(err, db.Close())
}

// ListUsers returns the users whose tenant files the data directory dir holds.
func ListUsers(dir string) ([]string, error) { return store.ListTenantFiles(dir) }

// ListDeletedUsers returns the users control.db's deletion log names in the data directory dir, which a server there
// has stopped using: the accounts whose data its next boot erases.
func ListDeletedUsers(ctx context.Context, dir string) ([]string, error) {
	db, err := store.OpenControl(ctx, filepath.Join(dir, store.ControlFile))
	if err != nil {
		return nil, err
	}
	var users []string
	err = db.Read(ctx, func(tx *sql.Tx) (err error) {
		users, err = controldb.New(tx).ListDeletedUsers(ctx)
		return err
	})
	return users, errors.Join(err, db.Close())
}

// ReadUserRows returns the rows of user's tenant file in the data directory dir, in the order they were added.
func ReadUserRows(ctx context.Context, dir, user string) ([]string, error) {
	return ReadRows(ctx, store.FormatTenantFilePath(dir, user))
}
