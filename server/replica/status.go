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
)

// Status is what the replica has done since the boot.
type Status struct {
	// Restored is what the boot restored.
	Restored Copied
	// Passes is each set's replication, by set name.
	Passes map[string]Pass
}

// Pass is a set's replication. Through is when the last pass that copied every file it tried began, so every change
// before it is in the bucket; Copied is what the last pass that copied anything copied.
type Pass struct {
	Through time.Time
	Copied  Copied
}

// Copied is files copied, their bytes, and how long it took.
type Copied struct {
	Files int
	Bytes int64
	Took  time.Duration
}

// Status returns what the replica has done since the boot.
func (r *Replica) Status() Status {
	r.mu.Lock()
	defer r.mu.Unlock()
	s := r.status
	s.Passes = maps.Clone(s.Passes)
	return s
}

// String is the status as /healthz shows it, a line per set and one for the restore, if the boot restored.
func (s Status) String() string {
	var b strings.Builder
	for _, set := range sets {
		p := s.Passes[set.name]
		through := "never"
		if !p.Through.IsZero() {
			through = p.Through.UTC().Format("2006-01-02T15:04:05.000Z07:00")
		}
		fmt.Fprintf(&b, "replicated %s through %s, last copying %s\n", set.name, through, p.Copied)
	}
	if s.Restored.Files > 0 {
		fmt.Fprintf(&b, "restored %s\n", s.Restored)
	}
	return b.String()
}

func (c Copied) String() string {
	return fmt.Sprintf("%d files, %d bytes in %s", c.Files, c.Bytes, c.Took.Round(time.Millisecond))
}

// Through reads from the data directory dir, as another process on the machine may, how far the bucket is complete:
// every change made before it is in the bucket. It is the start of the oldest of the sets' last passes, from their
// markers, or zero while a set has had no pass, or has files its last pass failed to copy.
func Through(dir string) (time.Time, error) {
	var through time.Time
	for i, s := range sets {
		marker := filepath.Join(dir, s.marker)
		fi, err := os.Stat(marker)
		if errors.Is(err, fs.ErrNotExist) {
			return time.Time{}, nil
		} else if err != nil {
			return time.Time{}, err
		}
		failing, err := readFailed(marker)
		if err != nil || len(failing) > 0 {
			return time.Time{}, err
		}
		if i == 0 || fi.ModTime().Before(through) {
			through = fi.ModTime()
		}
	}
	return through, nil
}
