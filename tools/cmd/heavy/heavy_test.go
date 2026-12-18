package main

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"testing"
	"testing/synctest"
	"time"

	"telephone.computer/shared/harness/sink"
	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/lock"
)

// makeSlots returns this Mac's count and floor in a fresh folder, on a disk with free bytes free.
func makeSlots(t *testing.T, free *atomic.Int64) lock.HeavySlots {
	t.Helper()
	return lock.HeavySlots{
		Dir:   filepath.Join(t.TempDir(), "heavy"),
		Count: lock.Slots,
		Floor: lock.SlotsFloor,
		Free:  func(string) (uint64, error) { return uint64(free.Load()), nil },
		Poll:  time.Second,
	}
}

func makeDisk(bytes int64) *atomic.Int64 {
	var free atomic.Int64
	free.Store(bytes)
	return &free
}

// job is what each builder's heavy job writes to the disk as it starts, and frees when it ends.
const job = 1 << 30

// crowd is how six builders' heavy jobs went: the most that ran at once, the least free disk, what heavy said.
type crowd struct {
	most   int32
	lowest int64
	said   string
}

// startBuilders run a heavy job each, the ith starting after i times gap, on a disk with free bytes free, in a synctest
// bubble, whose clock runs the 3-minute builds and the waits at once.
func startBuilders(t *testing.T, free int64, gap time.Duration) crowd {
	t.Helper()
	var c crowd
	synctest.Test(t, func(t *testing.T) {
		disk := makeDisk(free)
		heavy := makeSlots(t, disk)
		var running, most atomic.Int32
		var lowest atomic.Int64
		lowest.Store(free)
		build := func(context.Context, command.Spec, string, ...string) error {
			now := running.Add(1)
			for seen := most.Load(); now > seen && !most.CompareAndSwap(seen, now); seen = most.Load() {
			}
			left := disk.Add(-job)
			for seen := lowest.Load(); left < seen && !lowest.CompareAndSwap(seen, left); seen = lowest.Load() {
			}
			time.Sleep(3 * time.Minute) // the build
			disk.Add(job)
			running.Add(-1)
			return nil
		}
		out := &sink.Writer{}
		codes := make([]int, 6)
		var all sync.WaitGroup
		for i := range codes {
			all.Go(func() {
				time.Sleep(time.Duration(i) * gap)
				codes[i] = Job{Slots: heavy, Out: out, Run: build}.RunInSlot(t.Context(), []string{"gradle"}, Options{})
			})
		}
		all.Wait()
		if slices.ContainsFunc(codes, func(code int) bool { return code != 0 }) {
			t.Fatalf("exit codes %v:\n%s", codes, out.String())
		}
		c = crowd{most: most.Load(), lowest: lowest.Load(), said: out.String()}
	})
	return c
}

// Six builders start a heavy job each at once. They queue: no more run at once than there are slots, those that wait
// say who holds every slot, and every job runs.
func TestSixBuildersQueueForTheSlots(t *testing.T) {
	t.Parallel()
	c := startBuilders(t, 100<<30, 0)
	if c.most > lock.Slots {
		t.Errorf("%d jobs ran at once; the slots allow %d", c.most, lock.Slots)
	}
	if !strings.Contains(c.said, "heavy: gradle waits for a slot: all "+strconv.Itoa(lock.Slots)+" held, by pid ") {
		t.Errorf("no builder said what it waited for:\n%s", c.said)
	}
}

// Six builders start a heavy job each, a little over 10 seconds apart, on a disk with the floor and one job's output
// free. None starts under the floor, so the disk never falls below the floor less one job's output, and every job
// runs. Each builder looks at its own moment, as on the Mac, where waiters poll out of step: two that saw the disk
// free at one instant would both start (lock.SlotsFloor).
func TestSixBuildersQueueForTheDisk(t *testing.T) {
	t.Parallel()
	c := startBuilders(t, lock.SlotsFloor+job, 10100*time.Millisecond)
	if floor := int64(lock.SlotsFloor) - job; c.lowest < floor {
		t.Errorf("free disk fell to %.1f GiB, under the floor less one job's output", float64(c.lowest)/(1<<30))
	}
	want := "heavy: gradle waits for disk: " + lock.FormatGiB(lock.SlotsFloor-job) + " free, under the " + lock.FormatGiB(lock.SlotsFloor) +
		" floor"
	if !strings.Contains(c.said, want) {
		t.Errorf("no builder said what it waited for:\n%s", c.said)
	}
}

// The command runs with its slot held and named in its environment, and the slot is free again once it exits.
func TestTheCommandRunsInItsSlot(t *testing.T) {
	t.Parallel()
	heavy := makeSlots(t, makeDisk(100<<30))
	var env []string
	var holder string
	run := func(_ context.Context, spec command.Spec, name string, args ...string) error {
		env = spec.Env
		data, err := os.ReadFile(filepath.Join(heavy.Dir, "slot-0.lock"))
		holder = string(data)
		return err
	}
	var out strings.Builder
	job := Job{Slots: heavy, Out: &out, Run: run}
	if code := job.RunInSlot(t.Context(), []string{"xcodebuild", "test"}, Options{}); code != 0 {
		t.Fatalf("exit %d:\n%s", code, out.String())
	}
	if want := lock.SlotVar + "=" + filepath.Join(heavy.Dir, "slot-0.lock"); !slices.Contains(env, want) {
		t.Errorf("the command's environment %q lacks %s", env, want)
	}
	if !strings.HasPrefix(holder, "pid ") {
		t.Errorf("while the command ran, its slot said %q; want its holder", holder)
	}
	if data, err := os.ReadFile(filepath.Join(heavy.Dir, "slot-0.lock")); err != nil || len(data) != 0 {
		t.Errorf("after the command, its slot says %q, %v; want it cleared", data, err)
	}
	if out.String() != "" {
		t.Errorf("a job that did not wait said %q; it says so only with -verbose", out.String())
	}
}

// A heavy job started in a slot, as the gate's steps are, runs in that slot, and passes it on.
func TestAJobInASlotRunsInIt(t *testing.T) {
	t.Parallel()
	heavy := makeSlots(t, makeDisk(0)) // under the floor: a job that took a slot of its own would wait
	heavy.Held = "/repo/.git/heavy/slot-2.lock"
	var env []string
	run := func(_ context.Context, spec command.Spec, _ string, _ ...string) error {
		env = spec.Env
		return nil
	}
	var out strings.Builder
	if code := (Job{Slots: heavy, Out: &out, Run: run}).RunInSlot(t.Context(), []string{"gradle"}, Options{}); code != 0 {
		t.Fatalf("exit %d:\n%s", code, out.String())
	}
	if !slices.Contains(env, lock.SlotVar+"="+heavy.Held) {
		t.Errorf("the command's environment %q does not pass on its slot", env)
	}
}

// A job stopped while it waits, by Ctrl-C or by mise stopping its task, stops at once, runs nothing, and exits as a
// shell does for the signal.
func TestAStoppedWaitExitsAtOnce(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		heavy := makeSlots(t, makeDisk(100<<30))
		var held []*lock.Lock
		for range lock.Slots {
			builder, err := heavy.Take(t.Context(), "a builder", nil)
			if err != nil {
				t.Fatal(err)
			}
			held = append(held, builder)
		}
		// A lock no one can reach any more is closed by the collector, and its slot freed: the builders hold theirs
		// to the end, as a running build does, through a collection.
		runtime.GC()
		run := func(context.Context, command.Spec, string, ...string) error {
			t.Error("a stopped job ran its command")
			return nil
		}
		ctx, stop := context.WithCancelCause(t.Context())
		out := &sink.Writer{}
		code := make(chan int)
		go func() { code <- Job{Slots: heavy, Out: out, Run: run}.RunInSlot(ctx, []string{"gradle"}, Options{}) }()
		sink.Await(t, out, "heavy: gradle waits for a slot")
		stop(command.Stopped{Signal: syscall.SIGTERM})
		if got := <-code; got != 128+int(syscall.SIGTERM) {
			t.Fatalf("exit %d; want 143, as a shell reports SIGTERM:\n%s", got, out.String())
		}
		if !strings.Contains(out.String(), "heavy: gradle stopped by terminated while it waited") {
			t.Errorf("heavy did not say it stopped:\n%s", out.String())
		}
		for _, builder := range held {
			if err := builder.Release(); err != nil {
				t.Fatal(err)
			}
		}
	})
}

// A running command that heavy is stopped by SIGTERM gets the SIGTERM, cleans up, and frees its slot when it exits.
func TestAStoppedCommandCleansUp(t *testing.T) {
	t.Parallel()
	heavy := makeSlots(t, makeDisk(100<<30))
	args, ready, cleaned := fixture.MakeTermTrap(t)
	ctx, stop := context.WithCancelCause(t.Context())
	var out strings.Builder
	code := make(chan int)
	go func() { code <- Job{Slots: heavy, Out: &out, Run: command.Run}.RunInSlot(ctx, args, Options{}) }()
	ready()
	stop(command.Stopped{Signal: syscall.SIGTERM})
	if got := <-code; got != 128+int(syscall.SIGTERM) {
		t.Errorf("exit %d; want 143, as a shell reports SIGTERM:\n%s", got, out.String())
	}
	if !cleaned() {
		t.Error("the command was not let clean up")
	}
	if data, err := os.ReadFile(filepath.Join(heavy.Dir, "slot-0.lock")); err != nil || len(data) != 0 {
		t.Errorf("after the command, its slot says %q, %v; want it free", data, err)
	}
}

// heavy exits as the command did, so a task fails as its command does.
func TestTheCommandsExitIsHeavys(t *testing.T) {
	t.Parallel()
	var out strings.Builder
	job := Job{Slots: makeSlots(t, makeDisk(100<<30)), Out: &out, Run: command.Run}
	if code := job.RunInSlot(t.Context(), []string{"sh", "-c", "exit 3"}, Options{}); code != 3 {
		t.Fatalf("exit %d; want the command's 3:\n%s", code, out.String())
	}
	if code := job.RunInSlot(t.Context(), nil, Options{}); code != 2 || !strings.Contains(out.String(), "usage") {
		t.Fatalf("no command: exit %d; want 2 and the usage:\n%s", code, out.String())
	}
}

func TestDryRunTakesNoSlot(t *testing.T) {
	t.Parallel()
	heavy := makeSlots(t, makeDisk(100<<30))
	var out strings.Builder
	run := func(context.Context, command.Spec, string, ...string) error {
		t.Error("the dry run ran the command")
		return nil
	}
	job := Job{Slots: heavy, Out: &out, Run: run}
	if code := job.RunInSlot(t.Context(), []string{"gradle", "-p", "android"}, Options{DryRun: true}); code != 0 {
		t.Fatalf("exit %d", code)
	}
	want := "heavy: take one of " + strconv.Itoa(lock.Slots) + " slots in " + heavy.Dir + ", once " +
		lock.FormatGiB(lock.SlotsFloor) + " is free, then run: gradle -p android\n"
	if out.String() != want {
		t.Errorf("dry run said %q; want %q", out.String(), want)
	}
	if _, err := os.Stat(heavy.Dir); err == nil {
		t.Error("the dry run made the slots' folder")
	}
}
