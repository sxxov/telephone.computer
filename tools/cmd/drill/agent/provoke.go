package main

import (
	"context"
	"crypto/rand"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"time"

	"telephone.computer/server/alert"
	serverv1 "telephone.computer/server/gen/server/v1"
	"telephone.computer/server/replica"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/tools/cmd/drill/synthetic"
)

const (
	// fillerMiB is how much the slow step adds to control.db, in deferred rows of a MiB each that fall due long after
	// the drill: enough that a whole copy takes longer than replica.ControlEvery on the server's machine size, with
	// room on the volume for the copy's snapshot beside the restored tenant files.
	fillerMiB = 120
	// fillerName is the file in the data directory the late step fills the volume with: no set the replica copies
	// holds it.
	fillerName = ".drill-filler"
	// fullPercent is how full the late step makes the volume: past alert.DiskPercentMax.
	fullPercent = alert.DiskPercentMax + 5
	// lateBy is how long ago the late step's work first fell due: past alert.DeferredAgeMax.
	lateBy = 2 * alert.DeferredAgeMax
	// slowCopy is how long a pass may take to copy control.db at the slow step's size, rounded up: the drill's slow
	// passes copied up to 84 MB in 18 s, about 28 s at the whole filler's 126 MB.
	slowCopy = 30 * time.Second
	// settle bounds how long undo waits for the copy to catch up: a pass of each set, which starts within its
	// interval, and two slow copies of control.db, the one in flight when undo ends and the one after it.
	settle = replica.ControlEvery + replica.TenantsEvery + 2*slowCopy
)

// provoke does one step of making each alert fire on the server's machine (tools/cmd/drill's alerts phase):
//   - slow grows control.db, so its next copy is slower than its interval;
//   - late makes the replica's snapshot folder unusable to the server, so every copy fails and the copy falls behind,
//     then schedules deferred work first due lateBy ago that fails each time it runs, a change the next pass fails
//     to copy, and fills the volume past alert.DiskPercentMax;
//   - undo makes the snapshot folder usable again, puts the late work off for a year, empties the volume of the
//     filler, and waits until every change before it is in the bucket, so no pass is copying when the drill purges.
//
// Making control.db itself unreadable is no use: the server's connections hold a lock on it, so SQLite keeps each
// closed connection's descriptor and the next snapshot reopens the file through it, as the drill saw.
func provoke(ctx context.Context, s server, step string) (synthetic.Provoked, error) {
	control := filepath.Join(s.config.DataDir, store.ControlFile)
	snapshots := filepath.Join(s.config.DataDir, replica.TmpName)
	filler := filepath.Join(s.config.DataDir, fillerName)
	switch step {
	case "slow":
		return synthetic.Provoked{Did: []string{fmt.Sprintf("added %d MiB to control.db", fillerMiB)}}, grow(ctx, control)
	case "late":
		err := os.MkdirAll(snapshots, 0o700)
		if err == nil {
			err = os.Chmod(snapshots, 0)
		}
		if err == nil {
			err = schedule(ctx, control, makeLate(time.Now().Add(-lateBy)))
		}
		var wrote int64
		if err == nil {
			wrote, err = fill(s.config.DataDir, filler)
		}
		return synthetic.Provoked{Did: []string{
			"made the replica's snapshot folder unusable to the server",
			fmt.Sprintf("scheduled work first due %s ago that fails each time it runs", lateBy),
			fmt.Sprintf("filled the volume to %d%% with %d MiB", fullPercent, wrote>>20),
		}}, err
	case "undo":
		start := time.Now()
		removed := os.Remove(filler)
		if errors.Is(removed, fs.ErrNotExist) { // the late step did not get as far
			removed = nil
		}
		err := errors.Join(os.MkdirAll(snapshots, 0o700), os.Chmod(snapshots, 0o700),
			schedule(ctx, control, makeLate(start.AddDate(1, 0, 0))), removed)
		if err == nil {
			undone := time.Now() // after the last change undo makes
			settling, cancel := context.WithTimeout(ctx, settle)
			defer cancel()
			_, err = wait(settling, s, undone.Format(time.RFC3339Nano), false)
		}
		return synthetic.Provoked{Did: []string{
			"made the snapshot folder usable again", "put the late work off for a year", "removed any filler",
			fmt.Sprintf("the copy caught up in %s", time.Since(start).Round(time.Second)),
		}}, err
	}
	return synthetic.Provoked{}, fmt.Errorf("no step %q", step)
}

// grow adds fillerMiB rows of a MiB of random bytes to control.db's deferred work, due in a year, a write of ten at a
// time.
func grow(ctx context.Context, path string) error {
	payload := make([]byte, 1<<20)
	for i := 0; i < fillerMiB; i += 10 {
		f, err := store.OpenControl(ctx, path)
		if err != nil {
			return err
		}
		err = f.Write(ctx, func(tx *sql.Tx) error {
			q := controldb.New(tx)
			for j := i; j < min(i+10, fillerMiB); j++ {
				if _, err := rand.Read(payload); err != nil { // random, so the copy cannot shrink it
					return err
				}
				if err := q.ScheduleDeferred(ctx, controldb.ScheduleDeferredParams{
					Kind: serverv1.DeferredKind_DEFERRED_KIND_DOORBELL, Key: "drill-filler-" + fmt.Sprint(j),
					DueAt:   time.Now().AddDate(1, 0, 0).UnixMilli(),
					Payload: payload,
				}); err != nil {
					return err
				}
			}
			return nil
		})
		if err = errors.Join(err, f.Close()); err != nil {
			return err
		}
	}
	return nil
}

// makeLate returns the work the late step schedules, due at due: a doorbell that fails each time it runs, since the
// server wires no doorbell handler yet and its payload would not decode in one, so it ages while it waits out its
// backoff, as work that keeps failing does.
func makeLate(due time.Time) controldb.ScheduleDeferredParams {
	return controldb.ScheduleDeferredParams{
		Kind: serverv1.DeferredKind_DEFERRED_KIND_DOORBELL, Key: "drill-late", DueAt: due.UnixMilli(),
		Payload: []byte{0x0f}, // field 1 of wire type 7, which protobuf has not
	}
}

// schedule schedules work in control.db at path, in a write of its own.
func schedule(ctx context.Context, path string, work controldb.ScheduleDeferredParams) error {
	f, err := store.OpenControl(ctx, path)
	if err != nil {
		return err
	}
	err = f.Write(ctx, func(tx *sql.Tx) error { return controldb.New(tx).ScheduleDeferred(ctx, work) })
	return errors.Join(err, f.Close())
}

// fill writes zeros to the file at path, in the data directory dir, until the volume is fullPercent in use, and
// returns how much it wrote.
func fill(dir, path string) (int64, error) {
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return 0, err
	}
	chunk := make([]byte, 8<<20)
	var wrote int64
	for {
		percent, err := alert.MeasureDisk(dir)
		if err != nil || percent >= fullPercent {
			return wrote, errors.Join(err, f.Sync(), f.Close())
		}
		n, err := f.Write(chunk)
		wrote += int64(n)
		if err != nil {
			return wrote, errors.Join(err, f.Close())
		}
	}
}
