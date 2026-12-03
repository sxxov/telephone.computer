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
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/harness/templates"
)

func TestObserveReadsAgainAtTheInstantTheClockChangesTheRows(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		opened := time.Now()
		ends := opened.Add(time.Hour)
		// One row that reads "muted" until ends and "unmuted" from then on, when the clock changes it no more.
		read := func(_ context.Context, _ *coredb.Queries, now time.Time) ([]*corev1.TimelineRow, time.Time, error) {
			if now.Before(ends) {
				return makeRows("a:muted"), ends, nil
			}
			return makeRows("a:unmuted"), time.Time{}, nil
		}
		updates := observeUpdates(t, func(ctx context.Context,
			send func(*corev1.ObserveTimelineResponse) error) error {
			return Observe(ctx, s, read, corev1.NewObserveTimelineResponse, send)
		})
		if snapshot, err := receiveNext(updates); err != nil || describe(snapshot) != "snapshot a" {
			t.Fatalf("first update %q (%v), want the snapshot a", describe(snapshot), err)
		}

		// A commit before the instant reads the same rows, sends nothing, and keeps the instant.
		time.Sleep(time.Hour / 2)
		if err := s.Write(t.Context(), func(*coredb.Queries) error { return nil }); err != nil {
			t.Fatal(err)
		}
		time.Sleep(time.Until(ends) - time.Nanosecond)
		synctest.Wait()
		select {
		case o := <-updates:
			t.Fatalf("got %q (%v) before the instant, want nothing", describe(o.update), o.err)
		default:
		}
		if update, err := receiveNext(updates); err != nil || describe(update) != "update a" ||
			update.GetRows()[0].Text != "unmuted" || !time.Now().Equal(ends) {
			t.Fatalf("got %q (%v) after %v, want a's update to unmuted after %v", describe(update), err,
				time.Since(opened), time.Hour)
		}

		// Rows the clock no longer changes wait for a commit alone.
		if update, err := receiveNext(updates); !errors.Is(err, errNoUpdate) {
			t.Errorf("got %q (%v) after the last instant, want nothing until a commit", describe(update), err)
		}
	})
}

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
		observeTimeline(t, s.Store, &corev1.ObserveTimelineRequest{ChatKey: seedKey, Limit: 10})
		synctest.Wait() // the observer's first read waits in its reader's connect
	})
}
