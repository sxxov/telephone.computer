// Package disk builds the server's data directories for the tests of what reads and copies them: control.db and tenant
// files, opened as the server opens them (store.OpenControl, store.OpenTenant). A tenant file it writes holds a rows
// table of text rows, which Rows reads back. SignedIn adds the users a handler's test calls as, Registered a device the
// server rings, and PaidUntil ends a Space's paid period.
package disk

import (
	"context"
	"crypto/rand"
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
	"telephone.computer/shared/digest"
	apiv1 "telephone.computer/shared/gen/api/v1"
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

// SignIn adds user to control.db, open as f, signed in through provider on a device of their own, and returns the
// device's session token, which session.Gate admits as theirs, and the device's id. A user added already gets another
// device.
func SignIn(ctx context.Context, f *database.File, user string, provider apiv1.Provider) (token, device string,
	err error,
) {
	token, device = rand.Text(), rand.Text()
	return token, device, f.Write(ctx, func(tx *sql.Tx) error {
		q := controldb.New(tx)
		if err := q.AddUser(ctx, controldb.AddUserParams{ID: user, Provider: provider, Subject: user}); err != nil {
			return err
		}
		return q.AddDevice(ctx, controldb.AddDeviceParams{
			ID: device, UserID: user, Session: digest.Sum(digest.Session, token),
			Platform: apiv1.Platform_PLATFORM_IOS, Model: "iPhone18,1",
		})
	})
}

// RegisterDevice adds user to control.db, open as f, signed in on a device of their own whose push registration is
// token at FCM, as a SetPushRegistration that proved the token sets it, and returns the device's id.
func RegisterDevice(ctx context.Context, f *database.File, user, token string) (device string, err error) {
	_, device, err = SignIn(ctx, f, user, apiv1.Provider_PROVIDER_DEV)
	if err != nil {
		return "", err
	}
	return device, f.Write(ctx, func(tx *sql.Tx) error {
		_, err := controldb.New(tx).SetPushRegistration(ctx, controldb.SetPushRegistrationParams{
			DeviceID: device, Gateway: apiv1.PushGateway_PUSH_GATEWAY_FCM, Token: token,
		})
		return err
	})
}

// PayUntil pays for space, in control.db open as f, until until, as server/billing does on a store's word, but with no
// store: for the tests of what a paid period opens, such as authz's and GetState's, which are not billing's. It moves
// no member's state version, so a test calls it before reading the state it changes.
func PayUntil(ctx context.Context, f *database.File, space string, until time.Time) error {
	return f.Write(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, "INSERT INTO entitlements (space_id, until) VALUES (?, ?) "+
			"ON CONFLICT (space_id) DO UPDATE SET until = excluded.until", space, until.UnixMilli())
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
