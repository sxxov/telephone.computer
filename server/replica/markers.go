package replica

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"telephone.computer/server/store"
)

// readMarkerChange is when a change starts to count as new for a pass to location that starts at start: the last pass's
// start, from its marker, less the margin. Every file is new with no last pass; with one to another location, whose
// copy the new location lacks; and with one dated after start, when the clock is still behind where it stood at the
// last pass. That guard covers only a pass that starts before the clock has caught up. If the clock steps back and
// has caught up again by the next pass, a write made meanwhile and dated more than the margin before the marker is
// missed until the file's next write; one dated within the margin of it is still copied. Catching the first would take
// comparing wall and monotonic time through a clock seam, which RFC §9.4 rules out.
func readMarkerChange(marker, location string, start time.Time) (time.Time, error) {
	held, err := os.ReadFile(marker)
	if errors.Is(err, fs.ErrNotExist) || (err == nil && string(held) != location+"\n") {
		return time.Time{}, nil
	} else if err != nil {
		return time.Time{}, err
	}
	fi, err := os.Stat(marker)
	if err != nil || fi.ModTime().After(start) {
		return time.Time{}, err
	}
	return fi.ModTime().Add(-margin), nil
}

// touchMarker sets the marker at path to name location and to be dated t, writing it only when it names another
// location or none.
func touchMarker(path, location string, t time.Time) error {
	held, err := os.ReadFile(path)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	if string(held) != location+"\n" {
		if _, err := store.WriteFile(path, strings.NewReader(location+"\n")); err != nil {
			return err
		}
	}
	return os.Chtimes(path, t, t)
}

// restoredName is the marker in the data directory of the last restore into it: dated when it began, naming the
// location it restored from.
const restoredName = ".restored"

// ReadRestoredMarker returns when the last restore into the data directory dir began, or zero if none ever did. The
// bucket's copy goes back by up to a pass, so whatever the lost host did in that gap is gone, the nonces it took among
// them: the boot refuses every ID token issued before this time (idtoken.New). The marker lasts with the volume, so a
// later boot within a token's life refuses them still; one of a restore that died before control.db is in place is
// replaced by the next boot's, which restores again.
func ReadRestoredMarker(dir string) (time.Time, error) {
	fi, err := os.Stat(filepath.Join(dir, restoredName))
	if errors.Is(err, fs.ErrNotExist) {
		return time.Time{}, nil
	} else if err != nil {
		return time.Time{}, err
	}
	return fi.ModTime(), nil
}

// writeRestoredMarker records, durably, its date synced with it, that a restore into dir from location began at start,
// before it writes any file: control.db, the last, is in place only once the marker is.
func writeRestoredMarker(dir, location string, start time.Time) error {
	path := filepath.Join(dir, restoredName)
	if err := touchMarker(path, location, start); err != nil {
		return err
	}
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	return errors.Join(f.Sync(), f.Close(), syncDir(dir))
}

// readFailedMarker returns the keys the last pass of the set whose marker is marker failed to copy.
func readFailedMarker(marker string) ([]string, error) {
	b, err := os.ReadFile(marker + failedName)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	return strings.Fields(string(b)), err
}

// keepFailedMarker records keys, which a pass failed to copy, beside marker, durably, before the marker moves past
// them; or removes the record when there are none.
func keepFailedMarker(marker string, keys []string) error {
	p := marker + failedName
	if len(keys) == 0 {
		if err := os.Remove(p); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		return nil
	}
	slices.Sort(keys)
	if _, err := store.WriteFile(p, strings.NewReader(strings.Join(keys, "\n")+"\n")); err != nil {
		return err
	}
	return syncDir(filepath.Dir(p))
}
