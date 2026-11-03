package synthetic_test

import (
	"context"
	"database/sql"
	"errors"
	"io"
	"path/filepath"
	"testing"
	"time"

	"telephone.computer/server/config"
	"telephone.computer/server/logging"
	"telephone.computer/server/replica"
	"telephone.computer/server/store"
	"telephone.computer/tools/drill/synthetic"
)

var run = synthetic.Run{Name: "drill-test", Tenants: 30, Deleted: 3}

// restored seeds the run on a volume, copies it to bucket, restores it into dir and boots the store there, as the
// drill does on Fly, returning the bucket's keys after the boot.
func restored(ctx context.Context, lost, bucket, dir string) ([]string, error) {
	logger := logging.New(io.Discard)
	if _, err := run.Seed(ctx, lost, 4); err != nil {
		return nil, err
	}
	if err := replica.New(config.Replica{Dir: bucket}, lost, logger).Sync(ctx); err != nil {
		return nil, err
	}
	copies := replica.New(config.Replica{Dir: bucket}, dir, logger)
	if _, err := copies.Restore(ctx); err != nil {
		return nil, err
	}
	data, err := store.Open(ctx, dir, time.Now(), func(ctx context.Context, user string) error {
		return copies.Remove(ctx, replica.TenantKey(user))
	})
	if err != nil {
		return nil, err
	}
	if err := data.Close(); err != nil {
		return nil, err
	}
	return copies.Keys(ctx)
}

func TestARestoredRunVerifies(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	keys, err := restored(t.Context(), t.TempDir(), t.TempDir(), dir)
	if err != nil {
		t.Fatal(err)
	}
	v, err := run.Verify(t.Context(), dir, keys, 4)
	if err != nil || v.Problems != 0 || v.Kept != run.Tenants-run.Deleted || v.Erased != run.Deleted {
		t.Fatalf("Verify = %+v, %v; want every kept file whole and every deleted user erased", v, err)
	}
}

// Verify catches what a broken restore leaves: a row that differs, a deleted user's file that came back, or a copy
// of it still in the bucket.
func TestVerifyFindsWhatARestoreBroke(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	keys, err := restored(t.Context(), t.TempDir(), t.TempDir(), dir)
	if err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", filepath.Join(dir, store.TenantsName, store.TenantName(run.User(run.Tenants-1))))
	if err == nil {
		_, err = db.ExecContext(t.Context(), "UPDATE drill_rows SET body = x'00' WHERE id = 1")
		err = errors.Join(err, db.Close())
	}
	if err != nil {
		t.Fatal(err)
	}
	keys = append(keys, replica.TenantKey(run.User(0)))
	v, err := run.Verify(t.Context(), dir, keys, 4)
	if err != nil || v.Problems != 2 || v.Kept != run.Tenants-run.Deleted-1 {
		t.Fatalf("Verify = %+v, %v; want a changed file and a deleted user's copy found", v, err)
	}
}
