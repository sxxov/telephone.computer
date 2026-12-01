package store

import (
	"context"
	"errors"
	"testing"
	"testing/synctest"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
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
