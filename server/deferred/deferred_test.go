package deferred

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"maps"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"
	"unicode"

	"google.golang.org/protobuf/reflect/protoreflect"

	serverv1 "telephone.computer/server/gen/server/v1"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/database"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/logging"
)

// control is control.db as the server opens it.
var control = templates.New(store.OpenControl)

// doorbell is the kind every case schedules: deferred's CHECK holds a row to the binary's kinds, and the cases' work
// differs by its key alone.
const doorbell = serverv1.DeferredKind_DEFERRED_KIND_DOORBELL

// keyed is a key holding the sentinel, whose work panics. A key is an id, never content, but no log line names one
// either.
const keyed = "boom:key-" + sink.Sentinel

// readDue reads the work due by at, through the ticker's own query.
func readDue(ctx context.Context, f *database.File, at time.Time) (rows []controldb.ListDueDeferredRow, err error) {
	err = f.Read(ctx, func(tx *sql.Tx) (err error) {
		rows, err = controldb.New(tx).ListDueDeferred(ctx, controldb.ListDueDeferredParams{
			DueAt: at.UnixMilli(), Limit: 1000,
		})
		return err
	})
	return rows, err
}

// scheduleIn schedules work in a write of its own, as a request does.
func scheduleIn(ctx context.Context, f *database.File, work controldb.ScheduleDeferredParams) error {
	return f.Write(ctx, func(tx *sql.Tx) error { return controldb.New(tx).ScheduleDeferred(ctx, work) })
}

// work is a row a case schedules before its first tick, holding the sentinel as its payload.
type work struct {
	key   string        // what its handler does to it, then a colon (see handler)
	after time.Duration // when it is due, from the start
}

// tick is one of a case's ticks.
type tick struct {
	wait time.Duration // since the tick before
	ran  []string      // the keys it runs, in order
}

// makeHandlers returns the cases' handler, which tells run the key it runs, and then does what the key's prefix says:
// ok: succeeds, fail: fails, boom: panics with its payload the first time it runs the key, and chain: replaces ok:b's
// work.
func makeHandlers(f *database.File, run func(key string) (first bool)) map[serverv1.DeferredKind]Handler {
	return map[serverv1.DeferredKind]Handler{doorbell: func(ctx context.Context, key string, payload []byte) error {
		first := run(key)
		switch does, _, _ := strings.Cut(key, ":"); does {
		case "fail":
			return errors.New("the gateway is down")
		case "boom":
			if first {
				panic(errors.New(string(payload)))
			}
		case "chain":
			return scheduleIn(ctx, f, controldb.ScheduleDeferredParams{
				Kind: doorbell, Key: "ok:b", DueAt: time.Now().Add(time.Minute).UnixMilli(), Payload: []byte{},
			})
		}
		return nil
	}}
}

// newTicker is New's Ticker over f, or fails the test. The cases schedule doorbells alone, so every other kind's
// handler fails: a case that ran one would say so.
func newTicker(t *testing.T, f *database.File, handlers map[serverv1.DeferredKind]Handler, logger *slog.Logger,
) *Ticker {
	handlers = maps.Clone(handlers)
	handlers[serverv1.DeferredKind_DEFERRED_KIND_STORE_RECHECK] = func(context.Context, string, []byte) error {
		return errors.New("no case schedules a store recheck")
	}
	handlers[serverv1.DeferredKind_DEFERRED_KIND_ERASURE] = func(context.Context, string, []byte) error {
		return errors.New("no case schedules an erasure")
	}
	ticker, err := New(f, handlers, logger)
	if err != nil {
		t.Fatal(err)
	}
	return ticker
}

// A Ticker runs every kind of work, so New refuses handlers that leave a kind out, naming it.
func TestNewRefusesAKindWithoutAHandler(t *testing.T) {
	t.Parallel()
	_, err := New(control.Open(t), map[serverv1.DeferredKind]Handler{}, slog.New(slog.DiscardHandler))
	if err == nil || !strings.Contains(err.Error(), doorbell.String()) {
		t.Fatalf("New without a doorbell handler = %v, want an error naming the kind", err)
	}
}

// ticking are TestATickRunsDueWorkAndKeepsWhatFailed's cases.
var ticking = map[string]struct {
	work  []work
	ticks []tick
	left  map[string]int64 // each key left, with its attempts
	log   []string         // lines the log holds; none when it stays empty
}{
	"due work runs once and goes": {
		work:  []work{{"ok:due", -time.Second}, {"ok:later", time.Minute}},
		ticks: []tick{{0, []string{"ok:due"}}, {0, nil}}, left: map[string]int64{"ok:later": 0},
	},
	// A tick a millisecond before each backoff ends runs nothing.
	"failed work waits longer after each failure": {
		work: []work{{"fail:1", 0}},
		ticks: []tick{
			{0, []string{"fail:1"}},
			{DeriveBackoff(1) - time.Millisecond, nil}, {time.Millisecond, []string{"fail:1"}},
			{DeriveBackoff(2) - time.Millisecond, nil}, {time.Millisecond, []string{"fail:1"}},
			{DeriveBackoff(3) - time.Millisecond, nil}, {time.Millisecond, []string{"fail:1"}},
		},
		left: map[string]int64{"fail:1": 4},
		log: []string{
			`"msg":"deferred work failed","kind":"DEFERRED_KIND_DOORBELL","attempts":4,"err":"the gateway is down"`,
		},
	},
	// The panic fails only its own work: the tick goes on to the next, and the panicked work runs again after its
	// backoff. The log has the panic's type and frames, but not its value.
	"a panicking handler fails only its own work": {
		work:  []work{{keyed, -2 * time.Second}, {"ok:next", -time.Second}},
		ticks: []tick{{0, []string{keyed, "ok:next"}}, {DeriveBackoff(1), []string{keyed}}}, left: map[string]int64{},
		log: []string{
			`"msg":"deferred work panicked","kind":"DEFERRED_KIND_DOORBELL","panic":"*errors.errorString","frames":["`,
			// mise's GOFLAGS passes -trimpath, so a frame's file is its import path
			` telephone.computer/server/deferred/deferred_test.go:`,
			`"telephone.computer/server/deferred.(*Ticker).callHandler telephone.computer/server/deferred/deferred.go:`,
			`"msg":"deferred work failed","kind":"DEFERRED_KIND_DOORBELL","attempts":1,"err":"the handler panicked"`,
		},
	},
	// Work replaced after the tick read it, here by the handler before it, is not run: its new row waits its turn.
	"work replaced before its turn is not run": {
		work:  []work{{"chain:a", -2 * time.Second}, {"ok:b", -time.Second}},
		ticks: []tick{{0, []string{"chain:a"}}}, left: map[string]int64{"ok:b": 0},
	},
}

// A tick runs each row due, oldest first, with its kind's handler: work that succeeds goes, and work that fails stays,
// to run again after a backoff that doubles with each failure. Each row's payload is the sentinel: a payload is treated
// as hostile, and no log line holds it in any form. Work that succeeds logs nothing.
func TestATickRunsDueWorkAndKeepsWhatFailed(t *testing.T) {
	t.Parallel()
	for name, tc := range ticking {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				db := control.Open(t)
				for _, w := range tc.work {
					if err := scheduleIn(t.Context(), db, controldb.ScheduleDeferredParams{
						Kind: doorbell, Key: w.key, DueAt: time.Now().Add(w.after).UnixMilli(), Payload: []byte(sink.Sentinel),
					}); err != nil {
						t.Fatal(err)
					}
				}
				var ran, all []string // the keys the tick runs, and every tick
				log := sink.New(t)
				ticker := newTicker(t, db, makeHandlers(db, func(key string) bool {
					first := !slices.Contains(all, key)
					ran, all = append(ran, key), append(all, key)
					return first
				}), logging.New(log))

				start := time.Now()
				for _, tick := range tc.ticks {
					time.Sleep(tick.wait)
					ran = nil
					if err := ticker.Tick(t.Context()); err != nil {
						t.Fatal(err)
					}
					if !slices.Equal(ran, tick.ran) {
						t.Errorf("the tick at +%v ran %q, want %q", time.Since(start), ran, tick.ran)
					}
				}
				rows, err := readDue(t.Context(), db, time.Now().Add(24*time.Hour)) // all of it: a backoff is at most an hour
				if err != nil {
					t.Fatal(err)
				}
				left := map[string]int64{}
				for _, row := range rows {
					left[row.Key] = row.Attempts
				}
				if !maps.Equal(left, tc.left) {
					t.Errorf("left %v, want %v", left, tc.left)
				}
				if len(tc.log) == 0 {
					if out := log.String(); out != "" {
						t.Errorf("logged %s, want nothing", out)
					}
					return
				}
				sink.Clean(t, log, tc.log[0], tc.log[1:]...)
			})
		})
	}
}

func TestBackoffDoublesToAnHour(t *testing.T) {
	t.Parallel()
	for failures, want := range map[int64]time.Duration{
		1: time.Minute, 2: 2 * time.Minute, 6: 32 * time.Minute, 7: time.Hour, 1000: time.Hour,
	} {
		if got := DeriveBackoff(failures); got != want {
			t.Errorf("Backoff(%d) = %v, want %v", failures, got, want)
		}
	}
}

// The queue's age, as of the last tick, is how long ago the oldest work first fell due: work that keeps failing ages
// through its retries, work due later does not count until it is due, and work scheduled again starts over.
func TestTheQueueAgesWhileItsOldestWorkKeepsFailing(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		db := control.Open(t)
		schedule := func(key string, after time.Duration) error {
			return scheduleIn(t.Context(), db, controldb.ScheduleDeferredParams{
				Kind: doorbell, Key: key, DueAt: time.Now().Add(after).UnixMilli(), Payload: []byte{},
			})
		}
		ticker := newTicker(t, db, makeHandlers(db, func(string) bool { return true }), logging.New(sink.New(t)))
		if err := errors.Join(schedule("ok:later", 3*time.Hour), ticker.Tick(t.Context())); err != nil {
			t.Fatal(err)
		}
		if age := ticker.MeasureAge(time.Now()); age != 0 {
			t.Errorf("with only work due later, the age is %v, want 0", age)
		}
		if err := schedule("fail:1", 0); err != nil {
			t.Fatal(err)
		}
		for range 90 {
			if err := ticker.Tick(t.Context()); err != nil {
				t.Fatal(err)
			}
			time.Sleep(Interval)
		}
		if age := ticker.MeasureAge(time.Now()); age != 90*Interval {
			t.Errorf("after 90 intervals of failing, the age is %v, want %v", age, 90*Interval)
		}
		if err := errors.Join(schedule("fail:1", 0), ticker.Tick(t.Context())); err != nil {
			t.Fatal(err)
		}
		if age := ticker.MeasureAge(time.Now()); age != 0 {
			t.Errorf("after the work is scheduled again, the age is %v, want 0", age)
		}
	})
}

// Run runs work as it falls due, at once when a commit to control.db schedules it, and reads at least once an Interval,
// so an idle server queries control.db once a minute: work a second handle on the file schedules, whose commit the
// ticker is not told of, runs at that read. Run returns when its context ends.
func TestRunRunsWorkAsItFallsDue(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "control.db")
		var handles [2]*database.File // the server's, and another process's
		for i := range handles {
			f, err := store.OpenControl(t.Context(), path)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if err := f.Close(); err != nil {
					t.Error(err)
				}
			})
			handles[i] = f
		}
		db, other := handles[0], handles[1]
		schedule := func(f *database.File, key string, after time.Duration) {
			if err := scheduleIn(t.Context(), f, controldb.ScheduleDeferredParams{
				Kind: doorbell, Key: key, DueAt: time.Now().Add(after).UnixMilli(), Payload: []byte{},
			}); err != nil {
				t.Fatal(err)
			}
		}
		var mu sync.Mutex
		var ran []string
		ticker := newTicker(t, db, map[serverv1.DeferredKind]Handler{doorbell: func(_ context.Context, key string,
			_ []byte,
		) error {
			mu.Lock()
			defer mu.Unlock()
			ran = append(ran, key)
			return nil
		}}, slog.New(slog.DiscardHandler))
		ranAfter := func(wait time.Duration, want ...string) {
			time.Sleep(wait)
			synctest.Wait()
			mu.Lock()
			defer mu.Unlock()
			if !slices.Equal(ran, want) {
				t.Fatalf("after %v more, the ticker ran %q, want %q", wait, ran, want)
			}
		}
		schedule(db, "halfway", Interval/2)
		ctx, stop := context.WithCancel(t.Context())
		var running sync.WaitGroup
		running.Go(func() { ticker.Run(ctx) })

		ranAfter(Interval/2 - time.Millisecond)
		ranAfter(time.Millisecond, "halfway")
		schedule(db, "committed", 0)
		ranAfter(0, "halfway", "committed")
		schedule(other, "elsewhere", 0)
		ranAfter(Interval-time.Millisecond, "halfway", "committed")
		ranAfter(time.Millisecond, "halfway", "committed", "elsewhere")
		stop()
		running.Wait()
	})
}

// Work is claimed before its handler runs: while the handler runs, a second handle on control.db's file, as a
// restarted server would open it, already sees the attempt counted and the work not due until its backoff. So work
// whose handler kills the process (a fatal error, the kernel's out-of-memory kill) cannot crash-loop the server. The
// kill itself is an L5 case (RFC §9.1).
func TestWorkIsClaimedBeforeItsHandlerRuns(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "control.db")
		var handles [2]*database.File // the server's, and the restarted server's
		for i := range handles {
			f, err := store.OpenControl(t.Context(), path)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if err := f.Close(); err != nil {
					t.Error(err)
				}
			})
			handles[i] = f
		}
		db, restarted := handles[0], handles[1]
		if err := scheduleIn(t.Context(), db, controldb.ScheduleDeferredParams{
			Kind: doorbell, Key: "device-1", DueAt: time.Now().Add(-time.Second).UnixMilli(), Payload: []byte{},
		}); err != nil {
			t.Fatal(err)
		}
		var dueNow, dueAfterBackoff []controldb.ListDueDeferredRow
		var readErr error
		ticker := newTicker(t, db, map[serverv1.DeferredKind]Handler{doorbell: func(ctx context.Context, _ string,
			_ []byte,
		) error {
			dueNow, readErr = readDue(ctx, restarted, time.Now())
			if readErr == nil {
				dueAfterBackoff, readErr = readDue(ctx, restarted, time.Now().Add(DeriveBackoff(1)))
			}
			return nil
		}}, slog.New(slog.DiscardHandler))
		if err := ticker.Tick(t.Context()); err != nil || readErr != nil {
			t.Fatal(err, readErr)
		}
		if len(dueNow) != 0 || len(dueAfterBackoff) != 1 || dueAfterBackoff[0].Attempts != 1 {
			t.Fatalf("while the handler ran, a second handle saw %+v due at once and %+v after Backoff(1): want nothing "+
				"due before the backoff, then the work with its attempt counted", dueNow, dueAfterBackoff)
		}
	})
}

func TestATickDrainsMoreThanABatch(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		db := control.Open(t)
		const n = 2*batchRowsMax + 50
		for i := range n {
			if err := scheduleIn(t.Context(), db, controldb.ScheduleDeferredParams{
				Kind: doorbell, Key: time.Duration(i).String(), DueAt: time.Now().UnixMilli(), Payload: []byte{},
			}); err != nil {
				t.Fatal(err)
			}
		}
		ran := 0
		ticker := newTicker(t, db, map[serverv1.DeferredKind]Handler{doorbell: func(context.Context, string, []byte) error {
			ran++
			return nil
		}}, slog.New(slog.DiscardHandler))
		if err := ticker.Tick(t.Context()); err != nil {
			t.Fatal(err)
		}
		if ran != n {
			t.Fatalf("one tick ran %d of %d due rows", ran, n)
		}
	})
}

// A request may schedule the same kind and key while the ticker runs the old row. The ticker finishes the row it ran,
// by id, so the new work stays. The handler holds no connection while it runs, so the request's write is not blocked
// behind control.db's one connection.
func TestWorkScheduledWhileItRunsIsKept(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		db := control.Open(t)
		schedule := func(payload string) error {
			return scheduleIn(t.Context(), db, controldb.ScheduleDeferredParams{
				Kind: doorbell, Key: "device-1", DueAt: time.Now().Add(-time.Second).UnixMilli(), Payload: []byte(payload),
			})
		}
		if err := schedule("old"); err != nil {
			t.Fatal(err)
		}
		started, release := make(chan struct{}), make(chan struct{})
		run := func(_ context.Context, _ string, payload []byte) error {
			if string(payload) == "old" {
				close(started)
				<-release
			}
			return nil
		}
		ticker := newTicker(t, db, map[serverv1.DeferredKind]Handler{doorbell: run}, slog.New(slog.DiscardHandler))

		var ticking sync.WaitGroup
		var tickErr error
		ticking.Go(func() { tickErr = ticker.Tick(t.Context()) })
		<-started
		scheduleErr := schedule("new")
		close(release)
		ticking.Wait()
		if tickErr != nil || scheduleErr != nil {
			t.Fatal(tickErr, scheduleErr)
		}
		rows, err := readDue(t.Context(), db, time.Now())
		if err != nil || len(rows) != 1 || string(rows[0].Payload) != "new" || rows[0].Attempts != 0 {
			t.Fatalf("rows %+v, %v: want the work scheduled during the run, untouched", rows, err)
		}
	})
}

// findPayloadName returns the name of the payload message a kind names: the kind's name without its enum's prefix (the
// enum's name in UPPER_SNAKE, as tools/cmd/codegen's caseName drops it), in the message's case, as
// DEFERRED_KIND_DOORBELL names Doorbell.
func findPayloadName(kind protoreflect.EnumValueDescriptor) protoreflect.Name {
	var prefix strings.Builder
	for i, r := range string(kind.Parent().Name()) {
		if i > 0 && unicode.IsUpper(r) {
			prefix.WriteByte('_')
		}
		prefix.WriteRune(unicode.ToUpper(r))
	}
	prefix.WriteByte('_')
	var name strings.Builder
	for word := range strings.SplitSeq(strings.TrimPrefix(string(kind.Name()), prefix.String()), "_") {
		name.WriteString(word[:1] + strings.ToLower(word[1:]))
	}
	return protoreflect.Name(name.String())
}

// Each kind of work has its payload message beside it in schema/server/v1/deferred.proto, named as the kind is, and
// each message there is a kind's payload: a handler decodes its row's payload as that message alone, and no message
// waits for a kind that would run it.
func TestEveryKindHasItsPayloadMessageAndEveryMessageAKind(t *testing.T) {
	t.Parallel()
	enum := serverv1.DeferredKind_DEFERRED_KIND_UNSPECIFIED.Descriptor()
	file := enum.ParentFile()
	payloads := map[protoreflect.Name]bool{}
	for i := range enum.Values().Len() {
		kind := enum.Values().Get(i)
		if kind.Number() == 0 {
			continue
		}
		name := findPayloadName(kind)
		payloads[name] = true
		if file.Messages().ByName(name) == nil {
			t.Errorf("%s names no payload: add message %s to %s", kind.Name(), name, file.Path())
		}
	}
	for i := range file.Messages().Len() {
		if name := file.Messages().Get(i).Name(); !payloads[name] {
			t.Errorf("message %s is no kind's payload: add its DEFERRED_KIND_ value to %s, or remove it", name,
				enum.Name())
		}
	}
}
