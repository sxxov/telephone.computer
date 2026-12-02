// Package replica keeps a copy of the data directory in object storage and restores it on a new volume (RFC §7.2),
// so losing the host loses at most a pass interval plus the time a pass takes: ControlEvery of control.db and
// TenantsEvery of a tenant file, each plus its pass.
//
// A pass copies each file that changed since the last pass whole: a VACUUM INTO snapshot, one PUT. The bucket mirrors
// the data directory: control.db and tenants/<user>.db, under the replica's prefix. A pass finds what changed by the
// files' modification times against the start of the last pass, which a marker file's time keeps across restarts, so
// a restart copies what changed while it was down and nothing else. A marker also names the replica's location its time
// counts for, so the first pass after REPLICA names another copies every file there. A pass that starts before its
// marker's time, while the clock is still behind after stepping back, copies every file too; after a step back the
// clock has made up by the next pass, a write dated more than the margin before the marker is not caught
// (changedSince). The files a pass fails to copy are kept beside its marker, and the next pass tries them again. An
// idle server stats its files and makes no request; a tenant file costs one PUT per TenantsEvery while it changes.
//
// Measured by the restore drill on staging-v3's machine size (shared-cpu-1x, 256 MB) with 5,000 tenant files: a pass
// copied the 2,541 that had changed, 195 MB, in 49 s, and the server peaked at 45 MB; a boot restored all 5,001 files,
// about 410 MB, in 36.5 to 37.6 s, and served 47 to 49 s after its machine started.
//
// Litestream was measured first and does not fit. On Linux it holds 7 file descriptors and about 0.73 MiB of memory
// per database it watches, measured at 256 to 768 idle files, so 5,000 tenant files would need some 3.6 GB against a
// 256 MB machine; at its default one-second monitor, 768 idle files kept 0.4 to 0.5 of a core busy. Whole copies cost
// a file's size per change, which tenant files, small and mostly idle, can afford; control.db can while VACUUM INTO
// and a PUT take well under ControlEvery.
//
// Nothing here deletes a copy because its file is gone: an empty volume would otherwise erase the bucket. A user's copy
// goes only through Erase (RFC §7.7), with their file.
package replica

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"hash/crc32"
	"io/fs"
	"log/slog"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"golang.org/x/sync/errgroup"

	"telephone.computer/server/config"
	"telephone.computer/server/store"
	"telephone.computer/shared/logging"
)

const (
	// ControlEvery is how often a pass copies control.db when it changed: its recovery point.
	ControlEvery = 10 * time.Second
	// TenantsEvery is how often a pass copies the tenant files that changed: theirs.
	TenantsEvery = time.Minute
	// TenantsSet is the tenant files' set, as the log and the status name it; control.db's is store.ControlFile.
	TenantsSet = "tenant files"
	// margin is how much earlier than the last pass's start a change still counts as new, so a file whose modification
	// time the file system rounded down is copied again rather than missed.
	margin = 2 * time.Second
	// copiers is how many files a pass copies at once: each holds one snapshot on the volume and one request.
	copiers = 8
	// TmpName is the directory in the data directory where snapshots wait for their PUT, which the restore drill makes
	// unusable so that every copy fails.
	TmpName = ".replica-tmp"
	// failedName ends the name of the file, beside a set's marker, listing the keys its last pass failed to copy.
	failedName = ".failed"
	// Failed is the message of a pass, or a Hold, that failed to copy, logged at Error.
	Failed = "replication failed"
	// SlowPass is the message of a pass slower than its set allows, which the restore drill finds in the log.
	SlowPass = "replication pass slower than its interval"
)

// set is files a pass copies together, on its own schedule.
type set struct {
	// name is what the log and the status call the files.
	name logging.Name
	// marker is the file, in the data directory, whose modification time is the start of the last pass, and which
	// holds the replica's location that pass copied to.
	marker string
	every  time.Duration
	// slow, unless zero, is how long a pass that copies may take before it is logged as an error: control.db's must
	// stay within ControlEvery, or control.db needs WAL shipping instead of whole copies.
	slow time.Duration
	// keys lists the set's files in the data directory dir.
	keys func(dir string) ([]string, error)
}

var sets = []set{
	{
		name: store.ControlFile, marker: ".replicated-control", every: ControlEvery, slow: ControlEvery,
		keys: func(string) ([]string, error) { return []string{store.ControlFile}, nil },
	},
	{name: TenantsSet, marker: ".replicated-tenants", every: TenantsEvery, keys: func(dir string) ([]string, error) {
		users, err := store.ListTenantFiles(dir)
		keys := make([]string, len(users))
		for i, user := range users {
			keys[i] = FormatTenantKey(user)
		}
		return keys, err
	}},
}

func FormatTenantKey(user string) string {
	return path.Join(store.TenantFiles, store.FormatTenantFile(user))
}

// Replica copies the data directory dir to its bucket.
type Replica struct {
	bucket bucket
	// location is the bucket and prefix, or the directory, as REPLICA gives it (config.Replica.String).
	location string
	dir      string
	logger   *slog.Logger
	// locks serialize a key's copy with its erasure, so an erased copy does not come back from a pass in flight. Each
	// is a channel of one slot, not a sync.Mutex, so a wait for one ends with its context, and a synctest bubble counts
	// the waiter as durably blocked.
	locks [64]chan struct{}
	// nudge asks Run's control.db pass to start at once (AwaitLanded). It holds one ask, which covers every caller that
	// finds it full.
	nudge chan struct{}

	mu     sync.Mutex
	status Status
	// begun counts each set's passes begun, by set name: the numbers of Pass.ThroughPass.
	begun map[logging.Name]int
	// passed is closed, and replaced, as each pass ends.
	passed chan struct{}
}

// New returns the replica of the data directory dir that c describes. It touches neither.
func New(c config.Replica, dir string, logger *slog.Logger) *Replica {
	r := &Replica{
		bucket: newBucket(c), location: c.String(), dir: dir, logger: logger, nudge: make(chan struct{}, 1),
		status: Status{Passes: map[logging.Name]StatusPass{}}, begun: map[logging.Name]int{}, passed: make(chan struct{}),
	}
	for _, s := range sets {
		r.status.Passes[s.name] = StatusPass{}
	}
	for i := range r.locks {
		r.locks[i] = make(chan struct{}, 1)
	}
	return r
}

// Run copies each set's changed files every set.every, the first time at once, and control.db's also when AwaitLanded
// asks, until ctx ends.
func (r *Replica) Run(ctx context.Context) {
	var wg sync.WaitGroup
	for _, s := range sets {
		wg.Go(func() {
			ticker := time.NewTicker(s.every)
			defer ticker.Stop()
			for {
				if err := r.pass(ctx, s); err != nil && ctx.Err() == nil {
					r.logger.Error(Failed, logging.Attr.LogSet(s.name), logging.Attr.LogErr(err))
				}
				if !r.tickPass(ctx, s, ticker) {
					return
				}
			}
		})
	}
	wg.Wait()
}

// Sync copies every changed file now, one set after the other.
func (r *Replica) Sync(ctx context.Context) error {
	var err error
	for _, s := range sets {
		err = errors.Join(err, r.pass(ctx, s))
	}
	return err
}

// Erase erases user's tenant file (RFC §7.7), the one way a user's data leaves the volume and the bucket. Holding the
// lock on its key, so a pass copying the file finishes first and the next finds no file, it removes the bucket's copy,
// then the file's side files and the file last. A file still present means its erasure is unfinished, and Erase again
// finishes it. Nothing may hold the file open: the boot erases before it serves, and account deletion's deferred steps
// close the file's handles first.
func (r *Replica) Erase(ctx context.Context, user string) error {
	key := FormatTenantKey(user)
	unlock, err := r.lock(ctx, key)
	if err != nil {
		return err
	}
	defer unlock()
	if err := r.bucket.remove(ctx, key); err != nil {
		return fmt.Errorf("remove the copy: %w", err)
	}
	file := store.FormatTenantFilePath(r.dir, user)
	wal, shm := store.ListSideFiles(file)
	for _, p := range []string{wal, shm, file} {
		if err := os.Remove(p); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	}
	return nil
}

// Remove deletes key's copy, after any pass copying it. It erases no user, which is Erase's: only the drill's purge
// uses it, to empty a drill's prefix.
func (r *Replica) Remove(ctx context.Context, key string) error {
	unlock, err := r.lock(ctx, key)
	if err != nil {
		return err
	}
	defer unlock()
	return r.bucket.remove(ctx, key)
}

func (r *Replica) ListKeys(ctx context.Context) ([]string, error) { return r.bucket.list(ctx) }

// ReadVersioning reports whether the bucket keeps old versions of what it holds, as S3 names it: Enabled, Suspended, or
// empty when it never has. It must be empty: an older copy would bring back a deleted account or removed access (RFC
// §7.7). The restore drill checks it.
func (r *Replica) ReadVersioning(ctx context.Context) (string, error) {
	return r.bucket.readVersioning(ctx)
}

// lock takes the lock on key, waiting at most until ctx ends, and returns its release.
func (r *Replica) lock(ctx context.Context, key string) (unlock func(), err error) {
	l := r.locks[crc32.ChecksumIEEE([]byte(key))%uint32(len(r.locks))]
	select {
	case l <- struct{}{}:
		return func() { <-l }, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

// pass copies the files of s that changed since its last pass, and those the last pass failed to copy, then moves
// the marker to the pass's start. It keeps the files it fails to copy beside the marker, for the next pass to try
// again, so one failing file holds back no other. A pass that ctx ends moves nothing, so the next copies whatever it
// did not reach.
func (r *Replica) pass(ctx context.Context, s set) error {
	n := r.beginPass(s.name)
	defer r.endPass()
	start := time.Now()
	marker := filepath.Join(r.dir, s.marker)
	since, err := readMarkerChange(marker, r.location, start)
	if err != nil {
		return err
	}
	retry, err := readFailedMarker(marker)
	if err != nil {
		return err
	}
	keys, err := s.keys(r.dir)
	if err != nil {
		return err
	}
	changed := slices.Clone(retry)
	for _, key := range keys {
		if !slices.Contains(retry, key) && isModified(filepath.Join(r.dir, filepath.FromSlash(key)), since) {
			changed = append(changed, key)
		}
	}
	tmp, err := r.ensureSnapshots()
	if err != nil {
		return err
	}
	var (
		mu      sync.Mutex
		failing []string
	)
	copied, copyErr := runEach(ctx, changed, copiers, func(key string) (int64, error) {
		n, err := r.copy(ctx, tmp, key)
		if err != nil {
			mu.Lock()
			defer mu.Unlock()
			failing = append(failing, key)
		}
		return n, err
	})
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if len(retry) > 0 || len(failing) > 0 {
		if err := keepFailedMarker(marker, failing); err != nil {
			return err
		}
	}
	if err := touchMarker(marker, r.location, start); err != nil {
		return err
	}
	copied.Took = time.Since(start)
	r.mu.Lock()
	p := r.status.Passes[s.name]
	if len(failing) == 0 {
		p.Through, p.ThroughPass = start, n
	}
	if copied.Files > 0 {
		p.Copied = copied
	}
	r.status.Passes[s.name] = p
	r.mu.Unlock()
	if copied.Files > 0 {
		r.logger.Info("replicated", logging.Attr.LogSet(s.name), logging.Attr.LogFiles(copied.Files),
			logging.Attr.LogBytes(copied.Bytes), logging.Attr.LogElapsed(copied.Took))
	}
	if copied.Files > 0 && s.slow > 0 && copied.Took > s.slow {
		r.logger.Error(SlowPass, logging.Attr.LogSet(s.name),
			logging.Attr.LogBytes(copied.Bytes), logging.Attr.LogElapsed(copied.Took))
	}
	if copyErr != nil {
		return fmt.Errorf("copy %s: %w", s.name, copyErr)
	}
	return nil
}

// copy snapshots key's file into tmp and puts it, returning the copy's size: none if the file is gone. A snapshot a
// failure left behind is replaced by the key's next one.
func (r *Replica) copy(ctx context.Context, tmp, key string) (size int64, err error) {
	unlock, err := r.lock(ctx, key)
	if err != nil {
		return 0, err
	}
	defer unlock()
	snapshot := filepath.Join(tmp, strings.ReplaceAll(key, "/", "_"))
	if err := os.Remove(snapshot); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return 0, err
	}
	if err := store.CopyFileSnapshot(ctx, filepath.Join(r.dir, filepath.FromSlash(key)), snapshot); errors.Is(err, fs.ErrNotExist) {
		return 0, nil
	} else if err != nil {
		return 0, err
	}
	f, err := os.Open(snapshot)
	if err != nil {
		return 0, err
	}
	defer func() { err = errors.Join(err, f.Close(), os.Remove(snapshot)) }()
	fi, err := f.Stat()
	if err != nil {
		return 0, err
	}
	return fi.Size(), r.bucket.put(ctx, key, f, fi.Size())
}

// isModified reports whether the SQLite file at p changed at or after since: the file itself, or its WAL while it holds
// frames. Opening a file creates an empty WAL, which is no change.
func isModified(p string, since time.Time) bool {
	if fi, err := os.Stat(p); err != nil {
		return false
	} else if !fi.ModTime().Before(since) {
		return true
	}
	wal, _ := store.ListSideFiles(p)
	fi, err := os.Stat(wal)
	return err == nil && fi.Size() > 0 && !fi.ModTime().Before(since)
}

// runEach runs fn on every key, workers at a time, and adds up what they copied. Every key is tried unless ctx ends;
// the error counts the failures and wraps the first.
func runEach(ctx context.Context, keys []string, workers int, fn func(key string) (int64, error)) (StatusCopied, error) {
	var (
		mu     sync.Mutex
		copied StatusCopied
		failed int
		g      errgroup.Group
	)
	g.SetLimit(workers)
	for _, key := range keys {
		if ctx.Err() != nil {
			break
		}
		g.Go(func() error {
			n, err := fn(key)
			mu.Lock()
			defer mu.Unlock()
			if err != nil {
				failed++
				return err
			}
			if n > 0 {
				copied.Files++
				copied.Bytes += n
			}
			return nil
		})
	}
	if err := cmp.Or(g.Wait(), ctx.Err()); err != nil {
		return copied, fmt.Errorf("%d of %d failed, the first: %w", failed, len(keys), err)
	}
	return copied, nil
}

// ensureSnapshots returns the directory where a copy's snapshots wait for their PUT, TmpName in the data directory,
// made if need be.
func (r *Replica) ensureSnapshots() (string, error) {
	tmp := filepath.Join(r.dir, TmpName)
	return tmp, os.MkdirAll(tmp, 0o700)
}

// syncDir makes the renames in dir durable.
func syncDir(dir string) error {
	d, err := os.Open(dir)
	if err != nil {
		return err
	}
	return errors.Join(d.Sync(), d.Close())
}
