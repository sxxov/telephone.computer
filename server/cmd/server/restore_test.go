package main

import (
	"context"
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
	"telephone.computer/server/store/storetest"
)

const (
	deletedUser = "00000000-0000-4000-8000-0000000000d1"
	keptUser    = "00000000-0000-4000-8000-0000000000c1"
)

// lostHost makes dir the data directory of a host about to be lost, and copies it into the replica in bucket:
// control.db, whose deletion log names deletedUser, and the tenant files of deletedUser, whose erasure had not reached
// the bucket, and of keptUser, each holding a row.
func lostHost(ctx context.Context, dir, bucket string) error {
	v := storetest.Volume{Users: []string{deletedUser, keptUser}, Deleted: []string{deletedUser}}
	if err := v.Build(ctx, dir); err != nil {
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
	env := environment(dir, bucket, nil)
	var log strings.Builder
	ctx, cancel := context.WithCancel(t.Context())
	addrs, done := make(chan net.Addr, 1), make(chan error, 1)
	go func() {
		done <- serve(ctx, env, logging.New(&log), func(a net.Addr) { addrs <- a })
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
	if err != nil || res.Body.Close() != nil || res.StatusCode != http.StatusOK ||
		strings.Contains(string(body), "restored") || strings.Contains(string(body), "copying") {
		t.Errorf("healthz answered %d %q, %v; want 200 and no count of what was restored or copied", res.StatusCode,
			body, err)
	}
	cancel()
	if err := <-done; err != nil {
		t.Fatal(err)
	}

	tenants, err := store.Users(dir)
	if err != nil || !slices.Equal(tenants, []string{keptUser}) {
		t.Fatalf("the volume holds the tenant files of %q, %v; want %s's alone", tenants, err, keptUser)
	}
	if found, err := storetest.Rows(t.Context(), store.TenantPath(dir, keptUser)); err != nil ||
		!slices.Equal(found, []string{keptUser}) {
		t.Errorf("the restored tenant file holds %q, %v; want its row", found, err)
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
