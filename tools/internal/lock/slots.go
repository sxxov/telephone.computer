package lock

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// What this Mac takes at once (12 cores, 24 GB of memory, one disk that swap shares), measured on 2026-11-15. Memory
// is the limit, not the cores: every heavy job uses all twelve, and memory beyond the 24 GB goes to swap, on the same
// disk as the builds. Fifteen builders took swap from 7 to 13 GB and free disk from 12 to 2.4 GiB in six minutes;
// four builders and a gate, up to about seven heavy jobs, held the disk between 2.4 and 4.8 GiB, so three slots keep
// swap from taking the disk. The floor is the drive's stop line, 3 GiB, where a builder stopped by hand: with four
// builders free disk sat at 3.7 to 4.0 GiB for minutes, and a floor of 4 GiB held every heavy job for 3 minutes. The
// floor is read as a job starts: jobs that start together can each take their output below it, under 1 GiB a
// worktree.
const (
	// Slots is how many heavy jobs run at once.
	Slots = 3
	// SlotsFloor is the free disk, in bytes, under which a heavy job waits to start.
	SlotsFloor = 3 << 30
)

// retellAfter is how long a job waits before it says again what it waits for, when only the numbers changed.
const retellAfter = 5 * time.Minute

// SlotVar names the slot a process and everything it starts runs in. A heavy job that finds it set runs in that slot,
// so the gate's steps, and a task a heavy task starts, never wait for a second slot while holding one.
const SlotVar = "TELEPHONE_HEAVY_SLOT"

// HeavySlots are the slots heavy jobs take: Count lock files in Dir, one per job. A job waits while all are held, or
// while Free says the disk has under Floor bytes free.
type HeavySlots struct {
	Dir   string
	Count int
	Floor uint64
	// Free returns the free bytes on the disk that holds dir.
	Free func(dir string) (uint64, error)
	// Poll is how often a waiting job looks again.
	Poll time.Duration
	// Held is the slot this process already runs in (SlotVar), or "".
	Held string
}

// FindMachineSlots returns this Mac's heavy slots, in the repository's shared git folder gitDir, beside the gate's
// lock, as this process sees them: in the slot its environment names, if any.
func FindMachineSlots(gitDir string) HeavySlots {
	return HeavySlots{Dir: filepath.Join(gitDir, "heavy"), Count: Slots, Floor: SlotsFloor, Free: CountFree, Poll: time.Second,
		Held: os.Getenv(SlotVar)}
}

// Take takes a slot for holder, waiting while none is free or the disk is under the floor. It calls waiting with what
// it waits for, a slot or the disk, when that changes, and again after retellAfter while only the holders or the free
// bytes do. It stops waiting when ctx is done, and returns ctx's error. A process that already runs in a slot (Held)
// gets that one at once. The lock's Path is the slot, for SlotVar in what the holder starts.
func (h HeavySlots) Take(ctx context.Context, holder string, waiting func(reason string)) (*Lock, error) {
	if h.Held != "" {
		return &Lock{Path: h.Held}, nil
	}
	if err := os.MkdirAll(h.Dir, 0o755); err != nil {
		return nil, err
	}
	var told string
	var at time.Time
	unnamedBefore := false
	for {
		held, reason, unnamed, err := h.tryTake(holder)
		if held != nil || err != nil {
			return held, err
		}
		// A holder names itself just after it takes its slot and clears its name just before it frees it, so a slot
		// with no name is most likely changing hands: say who holds the slots once they are named, or a poll later.
		hold := unnamed && !unnamedBefore
		unnamedBefore = unnamed
		kind, _, _ := strings.Cut(reason, ":")
		if was, _, _ := strings.Cut(told, ":"); !hold && (kind != was || time.Since(at) >= retellAfter) && waiting != nil {
			waiting(reason)
			told, at = reason, time.Now()
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(h.Poll):
		}
	}
}

// tryTake takes a free slot, or says why it could not, and whether a slot it found held had no holder's name in it.
func (h HeavySlots) tryTake(holder string) (held *Lock, reason string, unnamed bool, err error) {
	free, err := h.Free(h.Dir)
	if err != nil {
		return nil, "", false, err
	}
	if free < h.Floor {
		return nil, fmt.Sprintf("disk: %s free, under the %s floor", FormatGiB(free), FormatGiB(h.Floor)), false, nil
	}
	holders := make([]string, 0, h.Count)
	for i := range h.Count {
		path := filepath.Join(h.Dir, "slot-"+strconv.Itoa(i)+".lock")
		file, err := os.OpenFile(path, os.O_RDWR|os.O_CREATE, 0o644)
		if err != nil {
			return nil, "", false, err
		}
		err = syscall.Flock(int(file.Fd()), syscall.LOCK_EX|syscall.LOCK_NB)
		if err == nil {
			held, err := claim(file, path, holder)
			return held, "", false, err
		}
		if !errors.Is(err, syscall.EWOULDBLOCK) {
			return nil, "", false, errors.Join(fmt.Errorf("lock %s: %w", path, err), file.Close())
		}
		current, _ := os.ReadFile(path)
		name := strings.TrimSpace(string(current))
		if name == "" {
			name, unnamed = "an unnamed holder", true
		}
		holders = append(holders, name)
		if err := file.Close(); err != nil {
			return nil, "", false, err
		}
	}
	return nil, fmt.Sprintf("a slot: all %d held, by %s", h.Count, strings.Join(holders, "; ")), unnamed, nil
}
