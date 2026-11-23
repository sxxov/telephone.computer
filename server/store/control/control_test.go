package control_test

import (
	"database/sql"
	"errors"
	"io/fs"
	"path/filepath"
	"slices"
	"testing"
	"testing/fstest"

	serverv1 "telephone.computer/server/gen/server/v1"
	"telephone.computer/server/store"
	"telephone.computer/server/store/control"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/templates"
)

// listMigrationsBefore returns control.db's migrations that come before the named one.
func listMigrationsBefore(t *testing.T, name string) fstest.MapFS {
	names, err := fs.Glob(control.Migrations, "*.sql")
	if err != nil {
		t.Fatal(err)
	}
	files := fstest.MapFS{}
	for _, n := range names[:slices.Index(names, name)] {
		body, err := fs.ReadFile(control.Migrations, n)
		if err != nil {
			t.Fatal(err)
		}
		files[n] = &fstest.MapFile{Data: body}
	}
	return files
}

// Work scheduled while deferred's kind was free text is still there, column for column, once the kind is held to the
// enum, and work scheduled after it takes an id none of it had.
func TestWorkScheduledBeforeKindsWereAnEnumSurvivesTheirMigration(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "control.db")
	old, err := templates.OpenMattn(t.Context(), path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := database.Migrate(t.Context(), old, listMigrationsBefore(t, "0010_deferred_kinds.sql")); err != nil {
		t.Fatal(err)
	}
	if _, err := old.ExecContext(t.Context(),
		`INSERT INTO deferred (id, kind, key, due_at, first_due_at, attempts, payload)
		VALUES (3, ?, 'device-1', 2000, 1000, 2, x'0a01'), (7, ?, 'subscription-1', 5000, 5000, 0, x'')`,
		serverv1.DeferredKind_DEFERRED_KIND_DOORBELL, serverv1.DeferredKind_DEFERRED_KIND_STORE_RECHECK,
	); err != nil {
		t.Fatal(err)
	}
	if err := old.Close(); err != nil {
		t.Fatal(err)
	}

	f, err := store.OpenControl(t.Context(), path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = f.Close() })
	if err := f.Write(t.Context(), func(tx *sql.Tx) error {
		return controldb.New(tx).ScheduleDeferred(t.Context(), controldb.ScheduleDeferredParams{
			Kind: serverv1.DeferredKind_DEFERRED_KIND_DOORBELL, Key: "device-2", DueAt: 9000, Payload: []byte{},
		})
	}); err != nil {
		t.Fatal(err)
	}
	var got []controldb.Deferred
	if err := f.Read(t.Context(), func(tx *sql.Tx) error {
		rows, err := tx.QueryContext(t.Context(),
			"SELECT id, kind, key, due_at, first_due_at, attempts, payload FROM deferred ORDER BY id")
		if err != nil {
			return err
		}
		for rows.Next() {
			var d controldb.Deferred
			if err := rows.Scan(&d.ID, &d.Kind, &d.Key, &d.DueAt, &d.FirstDueAt, &d.Attempts, &d.Payload); err != nil {
				return errors.Join(err, rows.Close())
			}
			got = append(got, d)
		}
		return errors.Join(rows.Err(), rows.Close())
	}); err != nil {
		t.Fatal(err)
	}
	want := []controldb.Deferred{
		{ID: 3, Kind: serverv1.DeferredKind_DEFERRED_KIND_DOORBELL, Key: "device-1", DueAt: 2000, FirstDueAt: 1000,
			Attempts: 2, Payload: []byte{0x0a, 0x01}},
		{ID: 7, Kind: serverv1.DeferredKind_DEFERRED_KIND_STORE_RECHECK, Key: "subscription-1", DueAt: 5000,
			FirstDueAt: 5000, Payload: []byte{}},
		{ID: 8, Kind: serverv1.DeferredKind_DEFERRED_KIND_DOORBELL, Key: "device-2", DueAt: 9000, FirstDueAt: 9000,
			Payload: []byte{}},
	}
	if !slices.EqualFunc(got, want, func(a, b controldb.Deferred) bool {
		return a.ID == b.ID && a.Kind == b.Kind && a.Key == b.Key && a.DueAt == b.DueAt && a.FirstDueAt == b.FirstDueAt &&
			a.Attempts == b.Attempts && string(a.Payload) == string(b.Payload)
	}) {
		t.Errorf("after the migration deferred holds %+v, want %+v", got, want)
	}
}

// A subscription's delete, by its payer's cascade too, deletes its recheck and no other work. Over every migration, so
// a later one that rebuilds deferred or store_subscriptions and loses the trigger fails here.
func TestARecheckGoesWithItsSubscription(t *testing.T) {
	t.Parallel()
	f, err := store.OpenControl(t.Context(), filepath.Join(t.TempDir(), "control.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = f.Close() })
	var gone, kept string
	if err := f.Write(t.Context(), func(tx *sql.Tx) error {
		_, err := tx.ExecContext(t.Context(), `
			INSERT INTO users (id, provider, subject, created_at) VALUES ('u1', ?1, 's1', 0), ('u2', ?1, 's2', 0);
			INSERT INTO store_subscriptions (store, ref, user_id, product, plan, status, access_until, period_start, said_at)
			VALUES (?2, 'token-1', 'u1', 'p', ?4, ?5, 9000, 0, 0), (?3, 'original-2', 'u2', 'p', ?4, ?5, 9000, 0, 0);`,
			apiv1.Provider_PROVIDER_APPLE, apiv1.Store_STORE_GOOGLE_PLAY, apiv1.Store_STORE_APP_STORE, apiv1.Plan_PLAN_TEAM,
			apiv1.SubscriptionStatus_SUBSCRIPTION_STATUS_ACTIVE)
		if err == nil {
			err = tx.QueryRowContext(t.Context(), `SELECT
				(SELECT recheck_key FROM store_subscriptions WHERE user_id = 'u1'),
				(SELECT recheck_key FROM store_subscriptions WHERE user_id = 'u2')`).Scan(&gone, &kept)
		}
		if err != nil {
			return err
		}
		for _, d := range []controldb.ScheduleDeferredParams{
			{Kind: serverv1.DeferredKind_DEFERRED_KIND_STORE_RECHECK, Key: gone},
			{Kind: serverv1.DeferredKind_DEFERRED_KIND_STORE_RECHECK, Key: kept},
			{Kind: serverv1.DeferredKind_DEFERRED_KIND_DOORBELL, Key: gone},
		} {
			d.DueAt, d.Payload = 9000, []byte{}
			if err := controldb.New(tx).ScheduleDeferred(t.Context(), d); err != nil {
				return err
			}
		}
		_, err = tx.ExecContext(t.Context(), "DELETE FROM users WHERE id = 'u1'")
		return err
	}); err != nil {
		t.Fatal(err)
	}
	var got []controldb.Deferred
	if err := f.Read(t.Context(), func(tx *sql.Tx) error {
		rows, err := tx.QueryContext(t.Context(), "SELECT kind, key FROM deferred ORDER BY id")
		if err != nil {
			return err
		}
		for rows.Next() {
			var d controldb.Deferred
			if err := rows.Scan(&d.Kind, &d.Key); err != nil {
				return errors.Join(err, rows.Close())
			}
			got = append(got, d)
		}
		return errors.Join(rows.Err(), rows.Close())
	}); err != nil {
		t.Fatal(err)
	}
	want := []controldb.Deferred{
		{Kind: serverv1.DeferredKind_DEFERRED_KIND_STORE_RECHECK, Key: kept},
		{Kind: serverv1.DeferredKind_DEFERRED_KIND_DOORBELL, Key: gone},
	}
	if !slices.EqualFunc(got, want, func(a, b controldb.Deferred) bool { return a.Kind == b.Kind && a.Key == b.Key }) {
		t.Errorf("after u1's account goes, deferred holds %+v, want %+v", got, want)
	}
}
