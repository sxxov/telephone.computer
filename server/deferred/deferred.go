// Package deferred runs the work that must outlive a request (RFC §7.3): each row of control.db's deferred table is a
// kind of work, a key and a due time. A ticker runs each row as it falls due: it reads when the earliest work is due
// at each commit to control.db, at that time, and at least once a minute, so an idle server makes one query a minute,
// which also tells how late the queue runs (Ticker.Age). Work is scheduled with the generated ScheduleDeferred, inside
// the transaction that decides it, and a restart loses nothing, since the rows are the queue.
package deferred

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"iter"
	"log/slog"
	"reflect"
	"sync/atomic"
	"time"

	serverv1 "telephone.computer/server/gen/server/v1"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/backoff"
	"telephone.computer/shared/database"
	"telephone.computer/shared/logging"
)

// Interval is the longest the ticker waits between reads: how often an idle server reads the queue.
const Interval = time.Minute

// errPanicked fails a row whose handler panicked, in place of the panic's value.
var errPanicked = errors.New("the handler panicked")

// batch bounds the rows one query reads. A tick reads again while a batch comes back full, so a backlog drains in
// one tick without holding it all in memory.
const batch = 100

// A Handler does one kind of work for key, with the payload, the kind's message (schema/server/v1) in binary. It runs
// outside any transaction, so it may call the network. When it returns nil the row goes; an error keeps the row and
// runs it again later, each retry waiting longer.
type Handler func(ctx context.Context, key string, payload []byte) error

// Ticker runs due work.
type Ticker struct {
	control  *database.File
	handlers map[serverv1.DeferredKind]Handler
	logger   *slog.Logger
	// firstDue is when the oldest work first fell due, and nextDue when the earliest work is due, in Unix
	// milliseconds, as the last tick read them; 0 for none.
	firstDue, nextDue atomic.Int64
}

// ListKinds yields every kind of work the binary knows, as the schema declares them: each needs a handler.
func ListKinds() iter.Seq[serverv1.DeferredKind] {
	return func(yield func(serverv1.DeferredKind) bool) {
		kinds := serverv1.DeferredKind_DEFERRED_KIND_UNSPECIFIED.Descriptor().Values()
		for i := range kinds.Len() {
			kind := serverv1.DeferredKind(kinds.Get(i).Number())
			if kind != serverv1.DeferredKind_DEFERRED_KIND_UNSPECIFIED && !yield(kind) {
				return
			}
		}
	}
}

// New returns a Ticker over control.db that runs each kind of work with its handler. It fails unless every kind has
// one, so a row always does: deferred's CHECK holds a row's kind to the binary's own, and database.Migrate refuses a
// binary older than its database.
func New(control *database.File, handlers map[serverv1.DeferredKind]Handler, logger *slog.Logger) (*Ticker, error) {
	for kind := range ListKinds() {
		if _, ok := handlers[kind]; !ok {
			return nil, fmt.Errorf("deferred: no handler for %s", kind)
		}
	}
	return &Ticker{control: control, handlers: handlers, logger: logger}, nil
}

// Run ticks at once, then again at the next commit to control.db, when the earliest work falls due, or after Interval,
// whichever comes first, until ctx ends; it returns once the tick in progress has recorded its outcome. It takes the
// commit signal before each tick reads, so a commit during a tick, its own claims included, brings one more read and
// none is missed: a burst of commits costs one read for each tick it spans. A tick cut short by ctx ending is not a
// failure: the work it did not claim stays due.
func (t *Ticker) Run(ctx context.Context) {
	timer := time.NewTimer(Interval)
	defer timer.Stop()
	for {
		commit := t.control.WaitNextCommit()
		if err := t.Tick(ctx); err != nil && ctx.Err() == nil {
			t.logger.Error("deferred tick failed", logging.Attr.LogErr(err))
		}
		timer.Reset(t.wait(time.Now()))
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		case <-commit:
		}
	}
}

// wait is how long Run waits before its next read, at the latest: until the earliest work falls due, as the last tick
// read it, or Interval.
func (t *Ticker) wait(now time.Time) time.Duration {
	next := t.nextDue.Load()
	if next == 0 {
		return Interval
	}
	return min(max(time.UnixMilli(next).Sub(now), 0), Interval)
}

// MeasureAge returns how long ago the oldest work in the queue first fell due, as of the last tick: how late the queue
// runs. It is zero when no work has fallen due, and before the first tick. Work that keeps failing ages while it waits
// out its backoff, so the deferred-queue age alert (server/alert) finds it.
func (t *Ticker) MeasureAge(now time.Time) time.Duration {
	first := t.firstDue.Load()
	if first == 0 {
		return 0
	}
	return max(now.Sub(time.UnixMilli(first)), 0)
}

// Tick runs every row due now, oldest first, one at a time. It reads first when the earliest work is due, and reads
// the due rows only when some are, so an idle tick makes one query. It reads from the read pool, and claims and
// finishes each row in a write of its own.
func (t *Ticker) Tick(ctx context.Context) error {
	var summary controldb.ReadDeferredSummaryRow
	if err := t.control.Read(ctx, func(tx *sql.Tx) (err error) {
		summary, err = controldb.New(tx).ReadDeferredSummary(ctx)
		return err
	}); err != nil {
		return err
	}
	t.firstDue.Store(summary.FirstDueAt)
	t.nextDue.Store(summary.NextDueAt)
	if summary.NextDueAt == 0 || summary.NextDueAt > time.Now().UnixMilli() {
		return nil
	}
	for {
		now := time.Now()
		var rows []controldb.ListDueDeferredRow
		if err := t.control.Read(ctx, func(tx *sql.Tx) (err error) {
			rows, err = controldb.New(tx).ListDueDeferred(ctx, controldb.ListDueDeferredParams{DueAt: now.UnixMilli(), Limit: batch})
			return err
		}); err != nil {
			return err
		}
		for _, row := range rows {
			if err := t.run(ctx, row, now); err != nil {
				return err
			}
		}
		if len(rows) < batch {
			return nil
		}
	}
}

// run claims one row, runs it, and deletes it when it is done. The claim commits the attempt and the retry's due time
// before the handler runs, so work that fails, or that kills the process (a fatal error, the kernel's out-of-memory
// kill), waits out its backoff after a restart instead of running again at once and crash-looping the server. Work
// replaced since it was read is not claimed; its new row runs in its own time. The deletion is recorded even when ctx
// has ended, since the work is done.
func (t *Ticker) run(ctx context.Context, row controldb.ListDueDeferredRow, now time.Time) error {
	var claimed int64
	err := t.control.Write(ctx, func(tx *sql.Tx) (err error) {
		claimed, err = controldb.New(tx).ClaimDeferred(ctx, controldb.ClaimDeferredParams{
			DueAt: now.Add(DeriveBackoff(row.Attempts + 1)).UnixMilli(), ID: row.ID,
		})
		return err
	})
	if err != nil || claimed == 0 {
		return err
	}
	if err = t.call(ctx, t.handlers[row.Kind], row); err == nil {
		done := context.WithoutCancel(ctx)
		return t.control.Write(done, func(tx *sql.Tx) error { return controldb.New(tx).FinishDeferred(done, row.ID) })
	}
	t.logger.Warn("deferred work failed", logging.Attr.LogKind(row.Kind), logging.Attr.LogAttempts(row.Attempts+1),
		logging.Attr.LogErr(err))
	return nil
}

// call runs a row's handler where the job enters, as Connect does a call (RFC §7.4; scope.Recovers lists this
// package): a panic fails only this row, which its claim has backed off like any failure, and the ticker goes on to the
// next. The panic is logged as its type and the frames, never its value, which may quote the work's payload, a value
// treated as hostile. A panic on a goroutine the handler starts is not caught.
func (t *Ticker) call(ctx context.Context, handler Handler, row controldb.ListDueDeferredRow) (err error) {
	defer func() {
		if value := recover(); value != nil {
			t.logger.Error("deferred work panicked", logging.Attr.LogKind(row.Kind),
				logging.Attr.LogPanic(reflect.TypeOf(value)), logging.Attr.LogStack())
			err = errPanicked
		}
	}()
	return handler(ctx, row.Key, row.Payload)
}

// BackoffMax is the longest wait DeriveBackoff gives: the wait between the attempts of work that keeps failing.
const BackoffMax = time.Hour

// DeriveBackoff returns how long work waits after its nth failure: Interval, doubling with each failure, at most
// BackoffMax. It never gives up: work that cannot finish stays visible, and the deferred-queue age alert (RFC §7.10)
// finds it.
func DeriveBackoff(failures int64) time.Duration {
	return backoff.DeriveDoubling(Interval, BackoffMax, failures)
}
