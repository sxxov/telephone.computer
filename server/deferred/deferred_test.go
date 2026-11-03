package deferred

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"telephone.computer/server/logging"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
)

// t0 is the tests' fixed now.
var t0 = time.Date(2026, 11, 4, 9, 0, 0, 0, time.UTC)

// sentinel stands for content a handler's work holds: no log may quote it.
const sentinel = "SENTINEL-raw-content"

// due reads the rows due at at, through the ticker's own query.
func due(ctx context.Context, control *sql.DB, at time.Time) ([]controldb.DueDeferredRow, error) {
	return controldb.New(control).DueDeferred(ctx, controldb.DueDeferredParams{DueAt: at.UnixMilli(), Limit: 1000})
}

func TestDueWorkRunsOnceAndGoes(t *testing.T) {
	t.Parallel()
	data, err := store.Open(t.Context(), t.TempDir(), t0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = data.Close() })
	q := controldb.New(data.Control)
	for _, w := range []controldb.ScheduleDeferredParams{
		{Kind: "recheck", Key: "due", DueAt: t0.Add(-time.Second).UnixMilli(), Payload: []byte("p1")},
		{Kind: "recheck", Key: "later", DueAt: t0.Add(time.Minute).UnixMilli(), Payload: []byte("p2")},
	} {
		if err := q.ScheduleDeferred(t.Context(), w); err != nil {
			t.Fatal(err)
		}
	}
	var ran []string
	ticker := New(data.Control, map[string]Handler{"recheck": func(_ context.Context, key string, payload []byte) error {
		ran = append(ran, key+" "+string(payload))
		return nil
	}}, logging.New(&strings.Builder{}), func() time.Time { return t0 })

	for range 2 {
		if err := ticker.Tick(t.Context()); err != nil {
			t.Fatal(err)
		}
	}
	if len(ran) != 1 || ran[0] != "due p1" {
		t.Fatalf("ran %q, want the due work once", ran)
	}
	rows, err := due(t.Context(), data.Control, t0.Add(time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0].Key != "later" {
		t.Fatalf("left %+v, want only the work not yet due", rows)
	}
}

func TestFailedWorkWaitsLongerAfterEachFailure(t *testing.T) {
	t.Parallel()
	data, err := store.Open(t.Context(), t.TempDir(), t0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = data.Close() })
	q := controldb.New(data.Control)
	if err := q.ScheduleDeferred(t.Context(), controldb.ScheduleDeferredParams{
		Kind: "email", Key: "invite-1", DueAt: t0.UnixMilli(), Payload: []byte{},
	}); err != nil {
		t.Fatal(err)
	}
	now := t0
	calls := 0
	var log strings.Builder
	ticker := New(data.Control, map[string]Handler{"email": func(context.Context, string, []byte) error {
		calls++
		return errors.New("resend is down")
	}}, logging.New(&log), func() time.Time { return now })

	// Each tick runs at the time the last failure set; one tick early, nothing runs.
	for failures, wait := range []time.Duration{time.Minute, 2 * time.Minute, 4 * time.Minute} {
		if err := ticker.Tick(t.Context()); err != nil {
			t.Fatal(err)
		}
		if calls != failures+1 {
			t.Fatalf("after %d ticks the handler ran %d times", failures+1, calls)
		}
		rows, err := due(t.Context(), data.Control, now.Add(wait-time.Millisecond))
		if err != nil || len(rows) != 0 {
			t.Fatalf("work is due again before %v: %+v %v", wait, rows, err)
		}
		if rows, err = due(t.Context(), data.Control, now.Add(wait)); err != nil || len(rows) != 1 || rows[0].Attempts != int64(failures+1) {
			t.Fatalf("after failure %d: due rows at +%v are %+v, %v; want the work with its attempts", failures+1, wait, rows, err)
		}
		now = now.Add(wait)
	}
	if !strings.Contains(log.String(), `"msg":"deferred work failed","kind":"email","attempts":3,"err":"resend is down"`) {
		t.Errorf("the failure log lacks its kind, attempts and error:\n%s", log.String())
	}
}

func TestBackoffDoublesToAnHour(t *testing.T) {
	t.Parallel()
	for failures, want := range map[int64]time.Duration{
		1: time.Minute, 2: 2 * time.Minute, 6: 32 * time.Minute, 7: time.Hour, 1000: time.Hour,
	} {
		if got := Backoff(failures); got != want {
			t.Errorf("Backoff(%d) = %v, want %v", failures, got, want)
		}
	}
}

func TestWorkWithoutAHandlerStays(t *testing.T) {
	t.Parallel()
	data, err := store.Open(t.Context(), t.TempDir(), t0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = data.Close() })
	q := controldb.New(data.Control)
	if err := q.ScheduleDeferred(t.Context(), controldb.ScheduleDeferredParams{
		Kind: "doorbell", Key: "user-1", DueAt: t0.UnixMilli(), Payload: []byte("PAYLOAD"),
	}); err != nil {
		t.Fatal(err)
	}
	var log strings.Builder
	if err := New(data.Control, nil, logging.New(&log), func() time.Time { return t0 }).Tick(t.Context()); err != nil {
		t.Fatal(err)
	}
	rows, err := due(t.Context(), data.Control, t0.Add(time.Minute))
	if err != nil || len(rows) != 1 || rows[0].Attempts != 1 {
		t.Fatalf("rows %+v, %v: want the work kept, with one failed attempt", rows, err)
	}
	if !strings.Contains(log.String(), `"kind":"doorbell"`) || strings.Contains(log.String(), "PAYLOAD") ||
		strings.Contains(log.String(), "user-1") {
		t.Errorf("the log should name the kind and neither key nor payload:\n%s", log.String())
	}
}

// A handler's panic fails only its own work: the tick runs the next row, the panicked row backs off and runs again,
// and the log has the panic's type and frames but neither its value nor the work's key or payload.
func TestAPanickingHandlerFailsOnlyItsOwnWork(t *testing.T) {
	t.Parallel()
	data, err := store.Open(t.Context(), t.TempDir(), t0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = data.Close() })
	q := controldb.New(data.Control)
	for _, w := range []controldb.ScheduleDeferredParams{
		{Kind: "boom", Key: "key-" + sentinel, DueAt: t0.Add(-2 * time.Second).UnixMilli(), Payload: []byte(sentinel)},
		{Kind: "recheck", Key: "next", DueAt: t0.Add(-time.Second).UnixMilli(), Payload: []byte{}},
	} {
		if err := q.ScheduleDeferred(t.Context(), w); err != nil {
			t.Fatal(err)
		}
	}
	now := t0
	var ran []string
	var log strings.Builder
	ticker := New(data.Control, map[string]Handler{
		"boom": func(_ context.Context, _ string, payload []byte) error {
			ran = append(ran, "boom")
			if len(ran) == 1 {
				panic(errors.New(string(payload)))
			}
			return nil
		},
		"recheck": func(_ context.Context, key string, _ []byte) error {
			ran = append(ran, key)
			return nil
		},
	}, logging.New(&log), func() time.Time { return now })

	if err := ticker.Tick(t.Context()); err != nil {
		t.Fatal(err)
	}
	if want := []string{"boom", "next"}; !slices.Equal(ran, want) {
		t.Fatalf("the first tick ran %q, want %q", ran, want)
	}
	rows, err := due(t.Context(), data.Control, t0.Add(Backoff(1)))
	if err != nil || len(rows) != 1 || rows[0].Kind != "boom" || rows[0].Attempts != 1 {
		t.Fatalf("rows %+v, %v: want the panicked work kept with one failed attempt", rows, err)
	}
	now = t0.Add(Backoff(1))
	if err := ticker.Tick(t.Context()); err != nil {
		t.Fatal(err)
	}
	if rows, err := due(t.Context(), data.Control, now.Add(time.Hour)); err != nil || len(ran) != 3 || len(rows) != 0 {
		t.Fatalf("after the retry the handlers ran %q and %+v is left, %v: want the panicked work run again and gone",
			ran, rows, err)
	}

	out := log.String()
	if strings.Contains(out, sentinel) || strings.Contains(out, "0x") {
		t.Fatalf("the log holds the panic's value, the work's key or payload, or argument words:\n%s", out)
	}
	for _, want := range []string{
		`"msg":"deferred work panicked","kind":"boom","panic":"*errors.errorString","frames":[`,
		`"telephone.computer/server/deferred.TestAPanickingHandlerFailsOnlyItsOwnWork.func2 /`,
		`/server/deferred/deferred_test.go:`,
		`"msg":"deferred work failed","kind":"boom","attempts":1,"err":"the handler panicked"`,
	} {
		if !strings.Contains(out, want) {
			t.Errorf("the log lacks %s:\n%s", want, out)
		}
	}
}

// Work replaced after a tick read it, here by the handler before it, is not claimed: its new row runs in its own time.
func TestWorkReplacedBeforeItsTurnRunsAsReplaced(t *testing.T) {
	t.Parallel()
	data, err := store.Open(t.Context(), t.TempDir(), t0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = data.Close() })
	q := controldb.New(data.Control)
	for _, w := range []controldb.ScheduleDeferredParams{
		{Kind: "chain", Key: "a", DueAt: t0.Add(-2 * time.Second).UnixMilli(), Payload: []byte{}},
		{Kind: "doorbell", Key: "b", DueAt: t0.Add(-time.Second).UnixMilli(), Payload: []byte("old")},
	} {
		if err := q.ScheduleDeferred(t.Context(), w); err != nil {
			t.Fatal(err)
		}
	}
	var ran []string
	ticker := New(data.Control, map[string]Handler{
		"chain": func(ctx context.Context, _ string, _ []byte) error {
			ran = append(ran, "chain")
			return q.ScheduleDeferred(ctx, controldb.ScheduleDeferredParams{
				Kind: "doorbell", Key: "b", DueAt: t0.Add(time.Minute).UnixMilli(), Payload: []byte("new"),
			})
		},
		"doorbell": func(_ context.Context, _ string, payload []byte) error {
			ran = append(ran, "doorbell "+string(payload))
			return nil
		},
	}, slog.New(slog.DiscardHandler), func() time.Time { return t0 })

	if err := ticker.Tick(t.Context()); err != nil || !slices.Equal(ran, []string{"chain"}) {
		t.Fatalf("the tick ran %q (%v), want only the work that replaced the other", ran, err)
	}
	rows, err := due(t.Context(), data.Control, t0.Add(time.Minute))
	if err != nil || len(rows) != 1 || string(rows[0].Payload) != "new" || rows[0].Attempts != 0 {
		t.Fatalf("rows %+v, %v: want the replacing work, unclaimed", rows, err)
	}
}

// Work is claimed before its handler runs: while the handler runs, a second handle on the data directory, as a
// restarted server would open it, already sees the attempt counted and the work not due until its backoff. So work
// whose handler kills the process (a fatal error, the kernel's out-of-memory kill) cannot crash-loop the server. The
// kill itself is an L5 case (RFC §9.1).
func TestWorkIsClaimedBeforeItsHandlerRuns(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	data, err := store.Open(t.Context(), dir, t0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = data.Close() })
	restarted, err := store.Open(t.Context(), dir, t0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = restarted.Close() })
	if err := controldb.New(data.Control).ScheduleDeferred(t.Context(), controldb.ScheduleDeferredParams{
		Kind: "boom", Key: "user-1", DueAt: t0.Add(-time.Second).UnixMilli(), Payload: []byte{},
	}); err != nil {
		t.Fatal(err)
	}
	var dueNow, dueAfterBackoff []controldb.DueDeferredRow
	var readErr error
	ticker := New(data.Control, map[string]Handler{"boom": func(ctx context.Context, _ string, _ []byte) error {
		dueNow, readErr = due(ctx, restarted.Control, t0)
		if readErr == nil {
			dueAfterBackoff, readErr = due(ctx, restarted.Control, t0.Add(Backoff(1)))
		}
		return nil
	}}, slog.New(slog.DiscardHandler), func() time.Time { return t0 })
	if err := ticker.Tick(t.Context()); err != nil || readErr != nil {
		t.Fatal(err, readErr)
	}
	if len(dueNow) != 0 || len(dueAfterBackoff) != 1 || dueAfterBackoff[0].Attempts != 1 {
		t.Fatalf("while the handler ran, a second handle saw %+v due at once and %+v after Backoff(1): want nothing "+
			"due before the backoff, then the work with its attempt counted", dueNow, dueAfterBackoff)
	}
}

func TestATickDrainsMoreThanABatch(t *testing.T) {
	t.Parallel()
	data, err := store.Open(t.Context(), t.TempDir(), t0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = data.Close() })
	q := controldb.New(data.Control)
	const n = 2*batch + 50
	for i := range n {
		if err := q.ScheduleDeferred(t.Context(), controldb.ScheduleDeferredParams{
			Kind: "recheck", Key: time.Duration(i).String(), DueAt: t0.UnixMilli(), Payload: []byte{},
		}); err != nil {
			t.Fatal(err)
		}
	}
	ran := 0
	ticker := New(data.Control, map[string]Handler{"recheck": func(context.Context, string, []byte) error {
		ran++
		return nil
	}}, slog.New(slog.DiscardHandler), func() time.Time { return t0 })
	if err := ticker.Tick(t.Context()); err != nil {
		t.Fatal(err)
	}
	if ran != n {
		t.Fatalf("one tick ran %d of %d due rows", ran, n)
	}
}

// A request may schedule the same kind and key while the ticker runs the old row. The ticker finishes the row it ran,
// by id, so the new work stays. The handler holds no connection while it runs, so the request's write is not blocked
// behind control.db's one connection.
func TestWorkScheduledWhileItRunsIsKept(t *testing.T) {
	t.Parallel()
	data, err := store.Open(t.Context(), t.TempDir(), t0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = data.Close() })
	q := controldb.New(data.Control)
	schedule := func(payload string) error {
		return q.ScheduleDeferred(t.Context(), controldb.ScheduleDeferredParams{
			Kind: "doorbell", Key: "user-1", DueAt: t0.Add(-time.Second).UnixMilli(), Payload: []byte(payload),
		})
	}
	if err := schedule("old"); err != nil {
		t.Fatal(err)
	}
	started, release := make(chan struct{}), make(chan struct{})
	ticker := New(data.Control, map[string]Handler{"doorbell": func(_ context.Context, _ string, payload []byte) error {
		if string(payload) == "old" {
			close(started)
			<-release
		}
		return nil
	}}, slog.New(slog.DiscardHandler), func() time.Time { return t0 })

	var wg sync.WaitGroup
	var tickErr error
	wg.Go(func() { tickErr = ticker.Tick(t.Context()) })
	<-started
	scheduleErr := schedule("new")
	close(release)
	wg.Wait()
	if tickErr != nil || scheduleErr != nil {
		t.Fatal(tickErr, scheduleErr)
	}
	rows, err := due(t.Context(), data.Control, t0)
	if err != nil || len(rows) != 1 || string(rows[0].Payload) != "new" || rows[0].Attempts != 0 {
		t.Fatalf("rows %+v, %v: want the work scheduled during the run, untouched", rows, err)
	}
}
