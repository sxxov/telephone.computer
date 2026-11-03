package replica

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"time"

	"telephone.computer/server/store"
)

// fetchers is how many files a restore downloads at once.
const fetchers = 16

// Restore copies the bucket into the data directory when control.db is not there: the first boot on a new volume,
// such as after the host was lost. A boot with control.db, or with an empty bucket, the first boot of all, restores
// nothing. It runs before store.Open, which then re-applies the deletion log.
//
// Tenant files come first and control.db last, so a restore that dies is done again whole at the next boot. Each file
// is written beside its place, synced and renamed over it, removing a WAL that is not its own. Each is dated before
// the restore began, by more than the passes' margin, and once every file is in place both markers move to now, so
// the first passes copy only what changes after the restore, such as a migration the boot applies.
func (r *Replica) Restore(ctx context.Context) (Copied, error) {
	start := time.Now()
	dated := start.Add(-margin - time.Second)
	if _, err := os.Stat(filepath.Join(r.dir, store.ControlName)); !errors.Is(err, fs.ErrNotExist) {
		return Copied{}, err
	}
	keys, err := r.bucket.list(ctx)
	if err != nil {
		return Copied{}, err
	}
	var tenants []string
	control := false
	for _, key := range keys {
		switch {
		case key == store.ControlName:
			control = true
		case path.Dir(key) == store.TenantsName && path.Ext(key) == path.Ext(store.TenantName("")):
			tenants = append(tenants, key)
		}
	}
	if !control && len(tenants) == 0 {
		return Copied{}, nil
	}
	if err := os.Mkdir(filepath.Join(r.dir, store.TenantsName), 0o700); err != nil && !errors.Is(err, fs.ErrExist) {
		return Copied{}, err
	}
	fetch := func(key string) (int64, error) { return r.fetch(ctx, key, dated) }
	copied, err := each(ctx, tenants, fetchers, fetch)
	if err == nil {
		err = syncDir(filepath.Join(r.dir, store.TenantsName))
	}
	if err == nil && control {
		var n int64
		if n, err = fetch(store.ControlName); err == nil {
			copied.Files++
			copied.Bytes += n
		}
	}
	if err == nil {
		err = syncDir(r.dir)
	}
	if err != nil {
		return Copied{}, err
	}
	now := time.Now()
	for _, s := range sets {
		if err := touch(filepath.Join(r.dir, s.marker), now); err != nil {
			return Copied{}, err
		}
	}
	copied.Took = time.Since(start)
	r.mu.Lock()
	r.status.Restored = copied
	r.mu.Unlock()
	return copied, nil
}

// fetch downloads key into its place in the data directory, dated dated, returning its size.
func (r *Replica) fetch(ctx context.Context, key string, dated time.Time) (int64, error) {
	dst := filepath.Join(r.dir, filepath.FromSlash(key))
	f, err := os.OpenFile(dst+".restoring", os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return 0, err
	}
	n, err := r.bucket.get(ctx, key, f)
	if err == nil {
		err = f.Sync()
	}
	if err := errors.Join(err, f.Close(), os.Chtimes(dst+".restoring", dated, dated)); err != nil {
		return 0, err
	}
	for _, stale := range []string{dst + "-wal", dst + "-shm"} {
		if err := os.Remove(stale); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return 0, err
		}
	}
	return n, os.Rename(dst+".restoring", dst)
}

// syncDir makes the renames in dir durable.
func syncDir(dir string) error {
	d, err := os.Open(dir)
	if err != nil {
		return err
	}
	return errors.Join(d.Sync(), d.Close())
}
