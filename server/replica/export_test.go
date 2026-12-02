package replica

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"

	"github.com/aws/aws-sdk-go-v2/aws"

	"telephone.computer/server/config"
	"telephone.computer/shared/logging"
)

// Margin is how much earlier than the last pass's start a change still counts as new.
const Margin = margin

// ListMarkers lists the paths of the passes' markers in the data directory dir.
func ListMarkers(dir string) []string {
	paths := make([]string, len(sets))
	for i, s := range sets {
		paths[i] = filepath.Join(dir, s.marker)
	}
	return paths
}

// MakeListedReplica returns the replica of the data directory dir whose bucket lists keys, holding under each its own
// name, and takes nothing: a listing that whoever holds the bucket's keys may have written, which no directory can
// list.
func MakeListedReplica(dir string, keys ...string) *Replica {
	r := New(config.Replica{Dir: "/listed"}, dir, logging.New(io.Discard))
	r.bucket = listed(keys)
	return r
}

// MakeSlowedReplica returns the replica of the data directory dir in the directory bucket, logging to logger, whose
// every put first calls wait: an upload over a slow link, as long as wait takes.
func MakeSlowedReplica(bucket, dir string, wait func(), logger *slog.Logger) *Replica {
	r := New(config.Replica{Dir: bucket}, dir, logger)
	r.bucket = slowed{r.bucket, wait}
	return r
}

type slowed struct {
	bucket
	wait func()
}

func (s slowed) put(ctx context.Context, key string, f *os.File, size int64) error {
	s.wait()
	return s.bucket.put(ctx, key, f, size)
}

// ReadCredentials reads what the bucket c names signs its requests with.
func ReadCredentials(ctx context.Context, c config.Replica) (aws.Credentials, error) {
	b, ok := newBucket(c).(s3Bucket)
	if !ok {
		return aws.Credentials{}, errors.New("no bucket: a directory")
	}
	return b.client.Options().Credentials.Retrieve(ctx)
}

type listed []string

func (listed) put(context.Context, string, *os.File, int64) error {
	return errors.New("a listing takes nothing")
}

func (listed) open(_ context.Context, key string) (io.ReadCloser, error) {
	return io.NopCloser(strings.NewReader(key)), nil
}

func (l listed) list(context.Context) ([]string, error) { return l, nil }

func (listed) remove(context.Context, string) error { return nil }

func (listed) readVersioning(context.Context) (string, error) { return "", nil }
