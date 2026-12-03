package lock_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
	"testing"
	"testing/synctest"
	"time"

	"telephone.computer/tools/internal/lock"
)

// makeSlots returns count heavy slots in a fresh folder, on a disk with free bytes free.
func makeSlots(t *testing.T, count int, free *atomic.Uint64) lock.HeavySlots {
	t.Helper()
	return lock.HeavySlots{
		Dir:   filepath.Join(t.TempDir(), "heavy"),
		Count: count,
		Floor: 4 << 30,
		Free:  func(string) (uint64, error) { return free.Load(), nil },
		Poll:  time.Second,
	}
}

func makePlenty() *atomic.Uint64 {
	var free atomic.Uint64
	free.Store(100 << 30)
	return &free
}

// A job beyond the count waits, told once who holds every slot, and takes the slot the first holder frees.
func TestAJobBeyondTheSlotsWaits(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		heavy := makeSlots(t, 2, makePlenty())
		first, err := heavy.Take(t.Context(), "first", nil)
		if err != nil {
			t.Fatal(err)
		}
		second, err := heavy.Take(t.Context(), "second", nil)
		if err != nil {
			t.Fatal(err)
		}
		told := make(chan string, 10)
		taken := make(chan *lock.Lock)
		go func() {
			third, err := heavy.Take(t.Context(), "third", func(reason string) { told <- reason })
			if err != nil {
				t.Error(err)
			}
			taken <- third
		}()
		if reason := <-told; reason != "a slot: all 2 held, by first; second" {
			t.Fatalf("the waiter was told %q", reason)
		}
		time.Sleep(time.Minute) // a minute of polls, each finding the same holders
		synctest.Wait()
		select {
		case <-taken:
			t.Fatal("the third job took a slot while both were held")
		default:
		}
		if err := first.Release(); err != nil {
			t.Fatal(err)
		}
		third := <-taken
		if data, err := os.ReadFile(third.Path); err != nil || strings.TrimSpace(string(data)) != "third" {
			t.Fatalf("slot %s = %q, %v; want the third holder", third.Path, data, err)
		}
		if len(told) != 0 {
			t.Errorf("the waiter was told again, with nothing changed: %q", <-told)
		}
		if err := errors.Join(second.Release(), third.Release()); err != nil {
			t.Fatal(err)
		}
	})
}

// lockByHand flocks slot i of heavy and writes nothing in it, as a holder is between taking its slot and naming itself
// in it, or between clearing its name and freeing it. It returns the file, to name a holder in and to close.
func lockByHand(t *testing.T, heavy lock.HeavySlots, i int) *os.File {
	t.Helper()
	if err := os.MkdirAll(heavy.Dir, 0o755); err != nil {
		t.Fatal(err)
	}
	file, err := os.OpenFile(filepath.Join(heavy.Dir, "slot-"+strconv.Itoa(i)+".lock"), os.O_RDWR|os.O_CREATE, 0o644)
	if err != nil {
		t.Fatal(err)
	}
	if err := syscall.Flock(int(file.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		t.Fatal(err)
	}
	return file
}

// A waiter that finds a holder not yet named looks again before it says who holds the slots, so it never names an
// empty holder: a holder names itself just after it takes its slot.
func TestAWaiterNamesAHolderOnceItHasNamedItself(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		heavy := makeSlots(t, 1, makePlenty())
		holder := lockByHand(t, heavy, 0)
		told := make(chan string, 10)
		taken := make(chan *lock.Lock, 1)
		go func() {
			held, err := heavy.Take(t.Context(), "waiter", func(reason string) { told <- reason })
			if err != nil && !errors.Is(err, context.Canceled) { // the bubble's end cancels a waiter a failure left
				t.Error(err)
			}
			taken <- held
		}()
		synctest.Wait()
		if len(told) != 0 {
			t.Fatalf("the waiter was told %q before the holder named itself", <-told)
		}
		if _, err := holder.WriteString("first\n"); err != nil {
			t.Fatal(err)
		}
		if reason := <-told; reason != "a slot: all 1 held, by first" {
			t.Fatalf("a poll later, the waiter was told %q", reason)
		}
		if err := holder.Close(); err != nil {
			t.Fatal(err)
		}
		if err := (<-taken).Release(); err != nil {
			t.Fatal(err)
		}
	})
}

// A holder still unnamed a poll later is said to be unnamed, so a waiter never waits without saying why.
func TestAWaiterSaysAHolderStayedUnnamed(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		heavy := makeSlots(t, 2, makePlenty())
		unnamed := lockByHand(t, heavy, 0)
		named, err := heavy.Take(t.Context(), "second", nil)
		if err != nil {
			t.Fatal(err)
		}
		told := make(chan string, 10)
		ctx, stop := context.WithCancel(t.Context())
		go func() { _, _ = heavy.Take(ctx, "waiter", func(reason string) { told <- reason }) }()
		if reason := <-told; reason != "a slot: all 2 held, by an unnamed holder; second" {
			t.Fatalf("the waiter was told %q", reason)
		}
		stop()
		if err := errors.Join(unnamed.Close(), named.Release()); err != nil {
			t.Fatal(err)
		}
	})
}

// A job waits while the disk is under the floor, though a slot is free, and says how much is free: again when free
// disk changes only after 5 minutes, so a long wait is seen without a line for every change.
func TestAJobWaitsForTheDiskFloor(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		var free atomic.Uint64
		free.Store(3 << 30)
		heavy := makeSlots(t, 3, &free)
		told := make(chan string, 10)
		taken := make(chan *lock.Lock)
		go func() {
			held, err := heavy.Take(t.Context(), "job", func(reason string) { told <- reason })
			if err != nil {
				t.Error(err)
			}
			taken <- held
		}()
		if reason := <-told; reason != "disk: 3.0 GiB free, under the 4.0 GiB floor" {
			t.Fatalf("the waiter was told %q", reason)
		}
		free.Store(3<<30 + 1<<29)
		time.Sleep(time.Minute)
		synctest.Wait()
		select {
		case <-taken:
			t.Fatal("the job started under the floor")
		case reason := <-told:
			t.Fatalf("the waiter was told %q a minute later", reason)
		default:
		}
		time.Sleep(5 * time.Minute)
		if reason := <-told; reason != "disk: 3.5 GiB free, under the 4.0 GiB floor" {
			t.Fatalf("5 minutes on, the waiter was told %q", reason)
		}
		free.Store(5 << 30)
		if err := (<-taken).Release(); err != nil {
			t.Fatal(err)
		}
	})
}

// A waiting job stops waiting when its context ends, as when Ctrl-C or mise stops it, and takes no slot.
func TestAStoppedWaitTakesNoSlot(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		heavy := makeSlots(t, 1, makePlenty())
		holder, err := heavy.Take(t.Context(), "holder", nil)
		if err != nil {
			t.Fatal(err)
		}
		ctx, stop := context.WithCancel(t.Context())
		told := make(chan string, 1)
		taken := make(chan error)
		go func() {
			_, err := heavy.Take(ctx, "waiter", func(reason string) { told <- reason })
			taken <- err
		}()
		<-told
		stop()
		if err := <-taken; !errors.Is(err, context.Canceled) {
			t.Fatalf("a stopped wait returned %v; want context.Canceled", err)
		}
		if err := holder.Release(); err != nil {
			t.Fatal(err)
		}
	})
}

// A process that runs in a slot, such as a gate's step, takes that one, never waiting for a second.
func TestAJobInASlotRunsInIt(t *testing.T) {
	t.Parallel()
	heavy := makeSlots(t, 0, makePlenty())
	heavy.Held = "/repo/.git/heavy/slot-1.lock"
	held, err := heavy.Take(t.Context(), "step", func(reason string) { t.Errorf("waited for %s", reason) })
	if err != nil || held.Path != heavy.Held {
		t.Fatalf("Take = %+v, %v; want the slot it runs in", held, err)
	}
	if err := held.Release(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(heavy.Dir); err == nil {
		t.Errorf("a job in a slot made the slots' folder")
	}
}

// The machine's slots are in the git folder, and know the slot the environment names.
func TestTheMachinesSlots(t *testing.T) {
	t.Setenv(lock.SlotVar, "/repo/.git/heavy/slot-0.lock")
	heavy := lock.FindMachineSlots("/repo/.git")
	if heavy.Dir != "/repo/.git/heavy" || heavy.Count != lock.Slots || heavy.Floor != lock.SlotsFloor ||
		heavy.Held != "/repo/.git/heavy/slot-0.lock" {
		t.Fatalf("FindMachineSlots = %+v", heavy)
	}
	free, err := lock.CountFree(t.TempDir())
	if err != nil || free == 0 {
		t.Fatalf("Free = %d, %v", free, err)
	}
}
