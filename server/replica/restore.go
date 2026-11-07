package replica

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"

	"telephone.computer/server/store"
)

// fetchers is how many files a restore downloads at once.
const fetchers = 16

// Restore runs at every boot, before store.Open and Run. It first removes what a process killed while writing left on
// the volume: the passes' snapshots waiting in TmpName, which no erasure would find, and files written only in part
// (store.Partial). Then, when control.db is not there, the first boot on a new volume, such as after the host was
// lost, it copies the bucket into the data directory. A boot with control.db, or with an empty bucket, the first boot
// of all, restores nothing. store.Open then re-applies the deletion log.
//
// The bucket's listing is a boundary (RFC §8.3): its keys become paths in the data directory, and whoever holds the
// bucket's keys writes it. A key other than control.db and tenants/<user>.db fails the boot, and so does a bucket
// holding files but no control.db: without its deletion log, a restore would bring back deleted users. Tenant files
// come first and control.db last, so a restore that dies is done again whole at the next boot. Each file is written
// beside its place, synced and renamed over it, removing side files that are not its own. Each is dated before the
// restore began, by more than the passes' margin, and once every file is in place both markers move to now, naming the
// location restored from, so the first passes copy only what changes after the restore, such as a migration the boot
// applies. Before any file, it records when it began, for RestoredAt.
func (r *Replica) Restore(ctx context.Context) (Copied, error) {
	if err := removeLeftovers(r.dir); err != nil {
		return Copied{}, err
	}
	start := time.Now()
	dated := start.Add(-margin - time.Second)
	control := filepath.Join(r.dir, store.ControlName)
	if _, err := os.Stat(control); !errors.Is(err, fs.ErrNotExist) {
		return Copied{}, err
	}
	keys, err := r.bucket.list(ctx)
	if err != nil || len(keys) == 0 {
		return Copied{}, err
	}
	users, err := restorable(keys)
	if err != nil {
		return Copied{}, err
	}
	if err := markRestored(r.dir, r.location, start); err != nil {
		return Copied{}, err
	}
	tenants := filepath.Join(r.dir, store.TenantsName)
	if err := os.Mkdir(tenants, 0o700); err != nil && !errors.Is(err, fs.ErrExist) {
		return Copied{}, err
	}
	copied, err := each(ctx, users, fetchers, func(user string) (int64, error) {
		return r.fetch(ctx, TenantKey(user), store.TenantPath(r.dir, user), dated)
	})
	err = cmp.Or(err, syncDir(tenants))
	if err == nil {
		var n int64
		if n, err = r.fetch(ctx, store.ControlName, control, dated); err == nil {
			copied.Files++
			copied.Bytes += n
		}
	}
	if err := cmp.Or(err, syncDir(r.dir)); err != nil {
		return Copied{}, err
	}
	now := time.Now()
	for _, s := range sets {
		if err := touch(filepath.Join(r.dir, s.marker), r.location, now); err != nil {
			return Copied{}, err
		}
	}
	copied.Took = time.Since(start)
	return copied, nil
}

// removeLeftovers removes the snapshots and the files written in part that a killed process left in the data
// directory dir.
func removeLeftovers(dir string) error {
	partial, err := filepath.Glob(filepath.Join(dir, "*"+store.Partial))
	tenants, tenantsErr := filepath.Glob(filepath.Join(dir, store.TenantsName, "*"+store.Partial))
	err = errors.Join(err, tenantsErr, os.RemoveAll(filepath.Join(dir, TmpName)))
	for _, p := range append(partial, tenants...) {
		err = errors.Join(err, os.Remove(p))
	}
	return err
}

// restorable checks the bucket's listing, keys, the boundary where a key from outside the server becomes a path in
// the data directory (RFC §8.3): it returns the users whose tenant files the bucket holds, and fails unless it holds
// control.db and nothing but tenant files besides. A tenant file's key lies directly in TenantsName, and its user is
// not empty, holds no path separator, and gives the key back through TenantKey.
func restorable(keys []string) ([]string, error) {
	var (
		users, stray []string
		control      bool
	)
	for _, key := range keys {
		name, inTenants := strings.CutPrefix(key, store.TenantsName+"/")
		user, isTenant := store.User(name)
		isTenant = isTenant && user != "" && !strings.ContainsAny(user, "/"+string(filepath.Separator))
		switch {
		case key == store.ControlName:
			control = true
		case inTenants && isTenant && TenantKey(user) == key:
			users = append(users, user)
		default:
			stray = append(stray, key)
		}
	}
	if len(stray) > 0 {
		return nil, fmt.Errorf("the bucket holds %d keys that are neither %s nor a tenant file, the first %q, so this "+
			"boot restores nothing", len(stray), store.ControlName, stray[0])
	}
	if !control {
		return nil, fmt.Errorf("the bucket holds %d files but no %s, whose deletion log a restore needs, so this "+
			"boot restores nothing", len(keys), store.ControlName)
	}
	return users, nil
}

// fetch downloads key into dst, its place in the data directory, dated dated, returning its size. Side files beside
// dst are not the copy's, and go first.
func (r *Replica) fetch(ctx context.Context, key, dst string, dated time.Time) (int64, error) {
	wal, shm := store.SideFiles(dst)
	for _, stale := range []string{wal, shm} {
		if err := os.Remove(stale); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return 0, err
		}
	}
	body, err := r.bucket.get(ctx, key)
	if err != nil {
		return 0, err
	}
	n, err := store.WriteFile(dst, body)
	if err := errors.Join(err, body.Close()); err != nil {
		return 0, err
	}
	return n, os.Chtimes(dst, dated, dated)
}

// syncDir makes the renames in dir durable.
func syncDir(dir string) error {
	d, err := os.Open(dir)
	if err != nil {
		return err
	}
	return errors.Join(d.Sync(), d.Close())
}
