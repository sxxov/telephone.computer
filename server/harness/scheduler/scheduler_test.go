package scheduler_test

import (
	"context"
	"database/sql"
	"testing"
	"testing/synctest"
	"time"

	"telephone.computer/server/deferred"
	serverv1 "telephone.computer/server/gen/server/v1"
	"telephone.computer/server/harness/scheduler"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/logging"
)

// control is control.db as the server opens it.
var control = templates.New(store.OpenControl)

// A Ticker runs the kinds its case gives with their handlers, and every other kind fails and stays queued.
func TestATickerRunsTheGivenKindsAndRefusesEveryOther(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		held := &sink.T{TB: t}
		f := control.Open(t)
		rang := 0
		ticker := scheduler.MakeTicker(held, f, map[serverv1.DeferredKind]deferred.Handler{
			serverv1.DeferredKind_DEFERRED_KIND_DOORBELL: func(context.Context, string, []byte) error {
				rang++
				return nil
			},
		}, logging.New(sink.New(t)))
		if err := f.Write(t.Context(), func(tx *sql.Tx) error {
			q := controldb.New(tx)
			for _, kind := range []serverv1.DeferredKind{
				serverv1.DeferredKind_DEFERRED_KIND_DOORBELL, serverv1.DeferredKind_DEFERRED_KIND_ERASURE,
			} {
				if err := q.ScheduleDeferred(t.Context(), controldb.ScheduleDeferredParams{
					Kind: kind, Key: "ana", DueAt: time.Now().UnixMilli(), Payload: []byte{},
				}); err != nil {
					return err
				}
			}
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		if err := ticker.Tick(t.Context()); err != nil {
			t.Fatal(err)
		}
		time.Sleep(time.Second)
		if err := ticker.Tick(t.Context()); err != nil {
			t.Fatal(err)
		}
		if age := ticker.MeasureAge(time.Now()); rang != 1 || age != time.Second {
			t.Errorf("rang %d times, the queue %s old; want once, and the erasure a second old, refused", rang, age)
		}
		if reported := held.End(); len(reported) != 0 {
			t.Errorf("the Ticker reported %q; want nothing", reported)
		}
	})
}
