package store

import (
	"context"
	"database/sql/driver"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/shared/harness/templates"
)

// stalledReads is the template of stores whose readers stall each connect until the store closes or every other
// goroutine in the bubble waits, and whose Close fails if a reader connected once it had closed.
var stalledReads = templates.New(func(ctx context.Context, path string) (*stalledStore, error) {
	stalled := &stalledStore{path: path, closed: make(chan struct{})}
	s, err := openReadingThrough(ctx, path, func(c driver.Connector) driver.Connector {
		return stalledConnector{Connector: c, store: stalled}
	})
	stalled.Store = s
	return stalled, err
})

// stalledStore is a Store whose readers connect through stalledConnector.
type stalledStore struct {
	*Store
	path     string
	closed   chan struct{}
	connects atomic.Int32
}

// stalledConnector holds a reader's connect until its store closes or every other goroutine in the bubble waits.
type stalledConnector struct {
	driver.Connector
	store *stalledStore
}

func (c stalledConnector) Connect(ctx context.Context) (driver.Conn, error) {
	c.store.connects.Add(1)
	select {
	case <-c.store.closed:
	case <-time.After(time.Second):
	}
	return c.Connector.Connect(ctx)
}

// Close closes the store, lets a held connect go on and waits for it, then fails if the store's directory gained a
// file: a reader's connect makes the WAL's two, so one that does so once the store has closed races TempDir's
// RemoveAll, which fails its test with "directory not empty" when they appear between its listing and its rmdir.
func (s *stalledStore) Close() error {
	err := s.Store.Close()
	closedWith, listErr := s.listFiles()
	close(s.closed)
	if s.connects.Load() > 0 {
		synctest.Wait()
	}
	after, readErr := s.listFiles()
	var late []string
	for name := range after {
		if !closedWith[name] {
			late = append(late, name)
		}
	}
	if len(late) > 0 {
		slices.Sort(late)
		err = errors.Join(err, fmt.Errorf("a reader made %v once the store had closed", late))
	}
	return errors.Join(err, listErr, readErr)
}

// listFiles lists the names in the store's directory.
func (s *stalledStore) listFiles() (map[string]bool, error) {
	entries, err := os.ReadDir(filepath.Dir(s.path))
	names := make(map[string]bool, len(entries))
	for _, e := range entries {
		names[e.Name()] = true
	}
	return names, err
}

// An observed query a test leaves running ends before the store closes, so no reader of it touches the file after.
func TestAnObservedQueryEndsBeforeItsStoreCloses(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := stalledReads.Open(t)
		observe(t, s.Store, &corev1.ObserveTimelineRequest{ChatKey: seedKey, Limit: 10})
		synctest.Wait() // the observer's first read waits in its reader's connect
	})
}
