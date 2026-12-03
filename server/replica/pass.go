package replica

import (
	"context"
	"fmt"
	"maps"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"telephone.computer/server/store"
	"telephone.computer/shared/logging"
)

// Passes counts each set's passes begun since the boot, by set name.
type Passes map[logging.Name]int

// CountPasses counts each set's passes begun so far. A pass that begins later reads every file after every write
// committed before the call, so once Status.Holds says so, the bucket holds them: passes are counted, not timed, as
// AwaitLanded's are, so no clock reading inside a transaction decides it.
func (r *Replica) CountPasses() Passes {
	r.mu.Lock()
	defer r.mu.Unlock()
	return maps.Clone(r.begun)
}

// beginPass counts a pass of the set named name as begun, before it reads any file, and returns its number.
func (r *Replica) beginPass(name logging.Name) int {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.begun[name]++
	return r.begun[name]
}

// endPass wakes every AwaitLanded waiting, as a pass ends.
func (r *Replica) endPass() {
	r.mu.Lock()
	defer r.mu.Unlock()
	close(r.passed)
	r.passed = make(chan struct{})
}

// tickPass waits for the next pass of s: its ticker, or for control.db an AwaitLanded asking, until ctx ends, and
// reports whether to pass.
func (r *Replica) tickPass(ctx context.Context, s set, ticker *time.Ticker) bool {
	var asked <-chan struct{}
	if s.name == store.ControlFile {
		asked = r.nudge
	}
	select {
	case <-ctx.Done():
		return false
	case <-ticker.C:
	case <-asked:
	}
	return true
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
	keys, err := s.listKeys(r.dir)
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
		n, err := r.copyKey(ctx, tmp, key)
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
