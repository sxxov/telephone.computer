// Package deferred runs the work that must outlive a request (RFC §7.3): each row of control.db's deferred table is a
// kind of work, a key and a due time. A ticker runs what is due once a minute, so an idle server makes one query a
// minute. Work is scheduled with the generated ScheduleDeferred, inside the transaction that decides it, and a
// restart loses nothing, since the rows are the queue.
package deferred

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"reflect"
	"time"

	"telephone.computer/server/logging"
	controldb "telephone.computer/server/store/control/gen"
)

// Interval is how often the ticker runs.
const Interval = time.Minute

// errNoHandler fails a row whose kind no handler runs: a binary older than its data, or a handler not wired in. The
// row stays, so the work runs once a binary that knows the kind does.
var errNoHandler = errors.New("no handler for this kind")

// errPanicked fails a row whose handler panicked, in place of the panic's value.
var errPanicked = errors.New("the handler panicked")

// batch bounds the rows one query reads. A tick reads again while a batch comes back full, so a backlog drains in
// one tick without holding it all in memory.
const batch = 100

// A Handler does one kind of work for key. It runs outside any transaction, so it may call the network. When it
// returns nil the row goes; an error keeps the row and runs it again later, each retry waiting longer.
type Handler func(ctx context.Context, key string, payload []byte) error

// Ticker runs due work.
type Ticker struct {
	queries  *controldb.Queries
	handlers map[string]Handler
	logger   *slog.Logger
	now      func() time.Time
}

// New returns a Ticker over control.db that runs each kind of work with its handler.
func New(control *sql.DB, handlers map[string]Handler, logger *slog.Logger, now func() time.Time) *Ticker {
	return &Ticker{queries: controldb.New(control), handlers: handlers, logger: logger, now: now}
}

// Run ticks every Interval until ctx ends, then returns once the tick in progress has recorded its outcome.
func (t *Ticker) Run(ctx context.Context) {
	ticker := time.NewTicker(Interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := t.Tick(ctx); err != nil {
				t.logger.Error("deferred tick failed", logging.Attr.Err(err))
			}
		}
	}
}

// Tick runs every row due now, oldest first, one at a time.
func (t *Ticker) Tick(ctx context.Context) error {
	for {
		now := t.now()
		rows, err := t.queries.DueDeferred(ctx, controldb.DueDeferredParams{DueAt: now.UnixMilli(), Limit: batch})
		if err != nil {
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

// run runs one row, then deletes it or schedules its retry. The outcome is recorded even when ctx has ended, since
// the work is done or failed either way.
func (t *Ticker) run(ctx context.Context, row controldb.DueDeferredRow, now time.Time) error {
	var err error
	if handler, ok := t.handlers[row.Kind]; ok {
		err = t.call(ctx, handler, row)
	} else {
		err = errNoHandler
	}
	record := context.WithoutCancel(ctx)
	if err == nil {
		return t.queries.FinishDeferred(record, row.ID)
	}
	t.logger.Warn("deferred work failed", logging.Attr.Kind(logging.Name(row.Kind)), logging.Attr.Attempts(row.Attempts+1),
		logging.Attr.Err(err))
	return t.queries.RetryDeferred(record, controldb.RetryDeferredParams{
		DueAt: now.Add(Backoff(row.Attempts + 1)).UnixMilli(), ID: row.ID,
	})
}

// call runs a row's handler at the job's boundary, as Connect does a call's (RFC §7.4): a panic fails only this row,
// which backs off like any failure, and the ticker goes on to the next. The panic is logged as its type and the
// frames, never its value, which may hold the work's content. A panic on a goroutine the handler starts is not caught.
func (t *Ticker) call(ctx context.Context, handler Handler, row controldb.DueDeferredRow) (err error) {
	defer func() {
		if value := recover(); value != nil {
			t.logger.Error("deferred work panicked", logging.Attr.Kind(logging.Name(row.Kind)),
				logging.Attr.Panic(reflect.TypeOf(value)), logging.Attr.Stack())
			err = errPanicked
		}
	}()
	return handler(ctx, row.Key, row.Payload)
}

// Backoff is how long work waits after its nth failure: Interval, doubling with each failure, at most an hour. It
// never gives up: work that cannot finish stays visible, and the deferred-queue age alert (RFC §7.10) finds it.
func Backoff(failures int64) time.Duration {
	return min(Interval<<min(failures-1, 6), time.Hour)
}
