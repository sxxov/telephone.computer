package main

import (
	"context"
	"database/sql"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"telephone.computer/server/config"
	"telephone.computer/server/logging"
	"telephone.computer/server/replica"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
)

const (
	deletedUser = "00000000-0000-4000-8000-0000000000d1"
	keptUser    = "00000000-0000-4000-8000-0000000000c1"
)

// lostHost makes dir the data directory of a host about to be lost, and copies it into the replica in bucket:
// control.db, whose deletion log names deletedUser, and the tenant files of deletedUser, whose erasure had not reached
// the bucket, and of keptUser, each holding a row.
func lostHost(ctx context.Context, dir, bucket string) error {
	control, err := store.OpenControl(ctx, filepath.Join(dir, store.ControlName))
	if err != nil {
		return err
	}
	err = errors.Join(controldb.New(control).LogDeletion(ctx, controldb.LogDeletionParams{UserID: deletedUser, DeletedAt: 1}),
		control.Close(), os.Mkdir(filepath.Join(dir, store.TenantsName), 0o700))
	for _, user := range []string{deletedUser, keptUser} {
		db, openErr := sql.Open("sqlite", filepath.Join(dir, store.TenantsName, store.TenantName(user)))
		_, createErr := db.ExecContext(ctx, "CREATE TABLE kept (row TEXT)")
		_, insertErr := db.ExecContext(ctx, "INSERT INTO kept VALUES (?)", user)
		err = errors.Join(err, openErr, createErr, insertErr, db.Close())
	}
	if err != nil {
		return err
	}
	return replica.New(config.Replica{Dir: bucket}, dir, logging.New(io.Discard)).Sync(ctx)
}

// A boot on an empty volume restores the replica before it serves, and erases what it brought back of a deleted
// user, the copy in the bucket too, so a deleted account stays deleted however often the host is lost.
func TestABootOnANewVolumeRestoresAndKeepsDeletedUsersDeleted(t *testing.T) {
	t.Parallel()
	bucket := t.TempDir()
	if err := lostHost(t.Context(), t.TempDir(), bucket); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	env := map[string]string{"DATA_DIR": dir, "ADDR": "127.0.0.1:0", "REPLICA": "file://" + bucket}
	var log strings.Builder
	ctx, cancel := context.WithCancel(t.Context())
	addrs, done := make(chan net.Addr, 1), make(chan error, 1)
	go func() {
		done <- run(ctx, func(k string) string { return env[k] }, logging.New(&log), func(a net.Addr) { addrs <- a })
	}()
	var addr net.Addr
	select {
	case addr = <-addrs:
	case err := <-done:
		t.Fatalf("boot failed: %v", err)
	}
	res, err := http.Get("http://" + addr.String() + "/healthz")
	if err != nil {
		t.Fatal(err)
	}
	body, err := io.ReadAll(res.Body)
	if err != nil || res.Body.Close() != nil || !strings.Contains(string(body), "restored 3 files") {
		t.Errorf("healthz answered %q, %v; want the restore of control.db and two tenant files", body, err)
	}
	cancel()
	if err := <-done; err != nil {
		t.Fatal(err)
	}

	tenants, err := filepath.Glob(filepath.Join(dir, store.TenantsName, "*.db"))
	if err != nil || !slices.Equal(tenants, []string{filepath.Join(dir, store.TenantsName, store.TenantName(keptUser))}) {
		t.Fatalf("the volume holds the tenant files %q, %v; want %s's alone", tenants, err, keptUser)
	}
	var row string
	db, err := sql.Open("sqlite", tenants[0])
	if err == nil {
		err = errors.Join(db.QueryRowContext(t.Context(), "SELECT row FROM kept").Scan(&row), db.Close())
	}
	if err != nil || row != keptUser {
		t.Errorf("the restored tenant file holds %q, %v; want its row", row, err)
	}
	if _, err := os.Stat(filepath.Join(bucket, replica.TenantKey(deletedUser))); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("the deleted user's copy is still in the bucket: %v", err)
	}
	for _, want := range []string{`"msg":"restored","files":3`, `"erased":1}`} {
		if !strings.Contains(log.String(), want) {
			t.Errorf("the log does not say %s:\n%s", want, log.String())
		}
	}
}
