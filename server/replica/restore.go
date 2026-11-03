package replica

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"time"

	"telephone.computer/server/store"
)

// fetchers is how many files a restore downloads at once.
const fetchers = 16

// Restore runs at every boot, before store.Open and Run. It first removes what a process killed while writing left on
// the volume: the passes' snapshots waiting in tmpName, which no erasure would find, and files written only in part
// (store.Partial). Then, when control.db is not there, the first boot on a new volume, such as after the host was
// lost, it copies the bucket into the data directory. A boot with control.db, or with an empty bucket, the first boot
// of all, restores nothing. store.Open then re-applies the deletion log.
//
// Every other file comes first and control.db last, so a restore that dies is done again whole at the next boot. A
// bucket holding files but no control.db fails the boot: without its deletion log, a restore would bring back deleted
// users. Each file is written beside its place, synced and renamed over it, removing side files that are not its own.
// Each is dated before the restore began, by more than the passes' margin, and once every file is in place both
// markers move to now, naming the location restored from, so the first passes copy only what changes after the
// restore, such as a migration the boot applies.
func (r *Replica) Restore(ctx context.Context) (Copied, error) {
	if err := removeLeftovers(r.dir); err != nil {
		return Copied{}, err
	}
	start := time.Now()
	dated := start.Add(-margin - time.Second)
	if _, err := os.Stat(filepath.Join(r.dir, store.ControlName)); !errors.Is(err, fs.ErrNotExist) {
		return Copied{}, err
	}
	keys, err := r.bucket.list(ctx)
	if err != nil || len(keys) == 0 {
		return Copied{}, err
	}
	if !slices.Contains(keys, store.ControlName) {
		return Copied{}, fmt.Errorf("the bucket holds %d files but no %s, whose deletion log a restore needs, so this "+
			"boot restores nothing", len(keys), store.ControlName)
	}
	others := slices.DeleteFunc(keys, func(key string) bool { return key == store.ControlName })
	fetch := func(key string) (int64, error) { return r.fetch(ctx, key, dated) }
	copied, err := each(ctx, others, fetchers, fetch)
	for _, dir := range parents(r.dir, others) {
		err = cmp.Or(err, syncDir(dir))
	}
	if err == nil {
		var n int64
		if n, err = fetch(store.ControlName); err == nil {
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
	r.mu.Lock()
	r.status.Restored = copied
	r.mu.Unlock()
	return copied, nil
}

// removeLeftovers removes the snapshots and the files written in part that a killed process left in the data
// directory dir.
func removeLeftovers(dir string) error {
	partial, err := filepath.Glob(filepath.Join(dir, "*"+store.Partial))
	tenants, tenantsErr := filepath.Glob(filepath.Join(dir, store.TenantsName, "*"+store.Partial))
	err = errors.Join(err, tenantsErr, os.RemoveAll(filepath.Join(dir, tmpName)))
	for _, p := range append(partial, tenants...) {
		err = errors.Join(err, os.Remove(p))
	}
	return err
}

// parents lists the directories in dir that keys' files are in, each once.
func parents(dir string, keys []string) []string {
	var dirs []string
	for _, key := range keys {
		if p := filepath.Dir(filepath.Join(dir, filepath.FromSlash(key))); !slices.Contains(dirs, p) {
			dirs = append(dirs, p)
		}
	}
	return dirs
}

// fetch downloads key into its place in the data directory, dated dated, returning its size. Side files beside its
// place are not the copy's, and go first.
func (r *Replica) fetch(ctx context.Context, key string, dated time.Time) (int64, error) {
	dst := filepath.Join(r.dir, filepath.FromSlash(key))
	if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
		return 0, err
	}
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
