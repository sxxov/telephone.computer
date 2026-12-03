package disk_test

import (
	"database/sql"
	"errors"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/harness/disk"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
)

var users = []string{"00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"}

// readModTime is when the file at path was last written.
func readModTime(path string) (time.Time, error) {
	fi, err := os.Stat(path)
	if err != nil {
		return time.Time{}, err
	}
	return fi.ModTime(), nil
}

// Build makes the data directory a Volume describes, as the server opens it: control.db holding the due deferred work
// and the deletion log, a tenant file per user holding their id, and, for a dated volume, every file last written then.
func TestBuildMakesTheDataDirectoryAVolumeDescribes(t *testing.T) {
	t.Parallel()
	for name, v := range map[string]disk.Volume{
		"an empty volume": {},
		"users, a deleted user and due work, dated": {
			Users: users, Deleted: []string{"00000000-0000-4000-8000-000000000009"}, Deferred: 2,
			Dated: time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC),
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			ctx, dir := t.Context(), t.TempDir()
			if err := v.Build(ctx, dir); err != nil {
				t.Fatal(err)
			}
			control := filepath.Join(dir, store.ControlFile)
			files := []string{control}
			for _, user := range v.Users {
				files = append(files, store.FormatTenantFilePath(dir, user))
			}
			for _, f := range files {
				if when, err := readModTime(f); err != nil || (!v.Dated.IsZero() && !when.Equal(v.Dated)) {
					t.Errorf("%s was last written %v, %v; want %v", f, when, err, v.Dated)
				}
			}
			if found, err := store.ListTenantFiles(dir); err != nil || !slices.Equal(found, v.Users) {
				t.Errorf("the volume holds the tenant files of %q, %v; want %q", found, err, v.Users)
			}
			for _, user := range v.Users {
				found, err := disk.ReadRows(ctx, store.FormatTenantFilePath(dir, user))
				if err != nil || !slices.Equal(found, []string{user}) {
					t.Errorf("%s's file holds %q, %v; want its id", user, found, err)
				}
			}
			db, err := store.OpenControl(ctx, control)
			if err != nil {
				t.Fatal(err)
			}
			var deleted []string
			var due []controldb.ListDueDeferredRow
			err = db.Read(ctx, func(tx *sql.Tx) (err error) {
				q := controldb.New(tx)
				if deleted, err = q.ListDeletedUsers(ctx); err != nil {
					return err
				}
				due, err = q.ListDueDeferred(ctx, controldb.ListDueDeferredParams{DueAt: 1, Limit: 10})
				return err
			})
			if err := errors.Join(err, db.Close()); err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(deleted, v.Deleted) || len(due) != v.Deferred {
				t.Errorf("control.db logs %q deleted and holds %d due rows; want %q and %d", deleted, len(due), v.Deleted,
					v.Deferred)
			}
		})
	}
}

// A token SignedIn returns passes the gate as its user's, on the device it names: signing the user in again adds a
// second device, and both tokens pass, each as its own.
func TestSignedInGivesASessionTheGateAdmits(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	f, err := store.OpenControl(ctx, filepath.Join(t.TempDir(), store.ControlFile))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = f.Close() })
	devices := map[string]bool{}
	for range 2 {
		token, device, err := disk.SignIn(ctx, f, users[0], apiv1.Provider_PROVIDER_DEV)
		if err != nil {
			t.Fatal(err)
		}
		admitted, err := session.Gate(f)(ctx, connect.Spec{Procedure: apiv1connect.DeviceServiceListProcedure},
			connect.Peer{}, http.Header{"Authorization": {"Bearer " + token}})
		if want := (session.Caller{User: users[0], Device: device}); err != nil || session.ReadCaller(admitted) != want {
			t.Fatalf("the gate admits a SignedIn token with %v; want it as %+v", err, want)
		}
		devices[device] = true
	}
	if len(devices) != 2 {
		t.Errorf("two sign-ins gave devices %v; want two", devices)
	}
}

// Registered signs a user in on a new device, which the server rings at the FCM token it was given.
func TestRegisteredRingsTheNewDeviceAtItsToken(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	f, err := store.OpenControl(ctx, filepath.Join(t.TempDir(), store.ControlFile))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = f.Close() })
	device, err := disk.RegisterDevice(ctx, f, users[0], "fcm-1")
	if err != nil {
		t.Fatal(err)
	}
	var reg controldb.ReadPushRegistrationRow
	var devices []string
	err = f.Read(ctx, func(tx *sql.Tx) (err error) {
		q := controldb.New(tx)
		if reg, err = q.ReadPushRegistration(ctx, device); err != nil {
			return err
		}
		devices, err = q.ListRegisteredDevices(ctx, users[0])
		return err
	})
	want := controldb.ReadPushRegistrationRow{Gateway: apiv1.PushGateway_PUSH_GATEWAY_FCM, Token: "fcm-1"}
	if err != nil || reg != want || !slices.Equal(devices, []string{device}) {
		t.Errorf("Registered left %+v and devices %v, %v; want %+v on %s alone", reg, devices, err, want, device)
	}
}

// PaidUntil gives a Space a paid period that ends when it says, and moves the end of one it has.
func TestPaidUntilEndsASpacesPaidPeriod(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	f, err := store.OpenControl(ctx, filepath.Join(t.TempDir(), store.ControlFile))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = f.Close() })
	const space = "00000000-0000-4000-8000-00000000000a"
	if err := f.Write(ctx, func(tx *sql.Tx) error {
		return controldb.New(tx).AddSpace(ctx, controldb.AddSpaceParams{
			ID: space, Name: "Family", Plan: apiv1.Plan_PLAN_TEAM, Color: apiv1.SpaceColor_SPACE_COLOR_BLUE, CreatedAt: 1,
		})
	}); err != nil {
		t.Fatal(err)
	}
	for _, until := range []time.Time{
		time.Date(2030, 1, 2, 3, 4, 5, 0, time.UTC), time.Date(2029, 1, 2, 3, 4, 5, 0, time.UTC),
	} {
		if err := disk.PayUntil(ctx, f, space, until); err != nil {
			t.Fatal(err)
		}
		var ends int64
		err := f.Read(ctx, func(tx *sql.Tx) error {
			return tx.QueryRowContext(ctx, "SELECT until FROM entitlements WHERE space_id = ?", space).Scan(&ends)
		})
		if err != nil || ends != until.UnixMilli() {
			t.Errorf("after PaidUntil(%v), the paid period ends at %d, %v; want %d", until, ends, err, until.UnixMilli())
		}
	}
}

// Rows reads back, in order, the rows AddRow and AddRows added, and makes no file where there is none.
func TestRowsReadsBackWhatWasAdded(t *testing.T) {
	t.Parallel()
	ctx, dir := t.Context(), t.TempDir()
	path := filepath.Join(dir, store.FormatTenantFile(users[0]))
	if err := disk.AddRow(ctx, path, "first"); err != nil {
		t.Fatal(err)
	}
	db, err := store.OpenTenant(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	if err := errors.Join(disk.AddRows(ctx, db, "second", "third"), db.Close()); err != nil {
		t.Fatal(err)
	}
	found, err := disk.ReadRows(ctx, path)
	if err != nil || !slices.Equal(found, []string{"first", "second", "third"}) {
		t.Errorf("Rows = %q, %v; want first, second and third", found, err)
	}
	missing := filepath.Join(dir, store.FormatTenantFile(users[1]))
	if found, err := disk.ReadRows(ctx, missing); !errors.Is(err, fs.ErrNotExist) || found != nil {
		t.Errorf("Rows of no file = %q, %v; want fs.ErrNotExist", found, err)
	}
	if _, err := os.Stat(missing); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("Rows made %s: %v", missing, err)
	}
}
