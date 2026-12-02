package replica

import (
	"context"
	"maps"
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
