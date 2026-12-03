package replica

import (
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"strings"
	"time"

	"telephone.computer/shared/logging"
)

// Status is what the replica has done since the boot.
type Status struct {
	// Passes is each set's replication, by set name: every set, a zero Pass until its first.
	Passes map[logging.Name]StatusPass
}

// StatusPass is a set's replication. Through is when the last pass that copied every file it tried began, so every
// change before it is in the bucket, and ThroughPass is that pass's number, counting the set's passes begun since the
// boot from 1; Copied is what the last pass that copied anything copied.
type StatusPass struct {
	Through     time.Time
	ThroughPass int
	Copied      StatusCopied
}

// StatusCopied is files copied, their bytes, and how long it took.
type StatusCopied struct {
	Files int
	Bytes int64
	Took  time.Duration
}

// ReadStatus returns what the replica has done since the boot.
func (r *Replica) ReadStatus() Status {
	r.mu.Lock()
	defer r.mu.Unlock()
	s := r.status
	s.Passes = maps.Clone(s.Passes)
	return s
}

// Holds says whether the bucket holds every write committed before begun was counted (Replica.CountPasses): for each set, a
// pass that began after it copied every file it tried. A nil begun is the count at boot, so it holds every write
// committed before the boot once each set has had such a pass.
func (s Status) Holds(begun Passes) bool {
	for _, set := range sets {
		if !s.hasPassedSince(set.name, begun[set.name]) {
			return false
		}
	}
	return true
}

// hasPassedSince reports whether a pass of the set named name that began after its begun-th since the boot copied every
// file it tried, so the bucket holds every write to the set's files committed before that one began.
func (s Status) hasPassedSince(name logging.Name, begun int) bool {
	return s.Passes[name].ThroughPass > begun
}

// String is the status as /healthz shows it: a line per set saying how far the bucket holds it, which is its lag. It
// shows no count: /healthz is public, and how many files a pass copies or a boot restores is how many users were
// active, or are.
func (s Status) String() string {
	var b strings.Builder
	for _, set := range sets {
		through := "never"
		if t := s.Passes[set.name].Through; !t.IsZero() {
			through = t.UTC().Format("2006-01-02T15:04:05.000Z07:00")
		}
		fmt.Fprintf(&b, "replicated %s through %s\n", set.name, through)
	}
	return b.String()
}

// ReadStatusThrough reads from the data directory dir, as another process on the machine may, how far the bucket is
// complete: every change made before it is in the bucket. It is the start of the oldest of the sets' last passes, from
// their markers, or zero while a set has had no pass, or has files its last pass failed to copy.
func ReadStatusThrough(dir string) (time.Time, error) {
	var through time.Time
	for i, s := range sets {
		marker := filepath.Join(dir, s.marker)
		fi, err := os.Stat(marker)
		if errors.Is(err, fs.ErrNotExist) {
			return time.Time{}, nil
		} else if err != nil {
			return time.Time{}, err
		}
		failing, err := readFailedMarker(marker)
		if err != nil || len(failing) > 0 {
			return time.Time{}, err
		}
		if i == 0 || fi.ModTime().Before(through) {
			through = fi.ModTime()
		}
	}
	return through, nil
}
