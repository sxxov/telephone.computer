package replica

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"

	"telephone.computer/server/config"
	"telephone.computer/server/logging"
)

const (
	// Margin is how much earlier than the last pass's start a change still counts as new.
	Margin = margin
	// TmpName is the directory in the data directory where snapshots wait for their PUT.
	TmpName = tmpName
)

// Markers are the paths of the passes' markers in the data directory dir.
func Markers(dir string) []string {
	paths := make([]string, len(sets))
	for i, s := range sets {
		paths[i] = filepath.Join(dir, s.marker)
	}
	return paths
}

// Listed returns the replica of the data directory dir whose bucket lists keys, holding under each its own name, and
// takes nothing: a listing that whoever holds the bucket's keys may have written, which no directory can list.
func Listed(dir string, keys ...string) *Replica {
	r := New(config.Replica{Dir: "/listed"}, dir, logging.New(io.Discard))
	r.bucket = listed(keys)
	return r
}

type listed []string

func (listed) put(context.Context, string, *os.File, int64) error {
	return errors.New("a listing takes nothing")
}

func (listed) get(_ context.Context, key string) (io.ReadCloser, error) {
	return io.NopCloser(strings.NewReader(key)), nil
}

func (l listed) list(context.Context) ([]string, error) { return l, nil }

func (listed) remove(context.Context, string) error { return nil }
