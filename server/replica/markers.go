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

// changedSince is when a change starts to count as new for a pass to location that starts at start: the last pass's
// start, from its marker, less the margin. Every file is new with no last pass; with one to another location, whose
// copy the new location lacks; and with one that started after start, since the clock stepped back, so a change since
// may be dated before the marker.
func changedSince(marker, location string, start time.Time) (time.Time, error) {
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

// touch sets the marker at path to name location and to be dated t, writing it only when it names another location
// or none.
func touch(path, location string, t time.Time) error {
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

// readFailed returns the keys the last pass of the set whose marker is marker failed to copy.
func readFailed(marker string) ([]string, error) {
	b, err := os.ReadFile(marker + failedName)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	return strings.Fields(string(b)), err
}

// keepFailed records keys, which a pass failed to copy, beside marker, durably, before the marker moves past them; or
// removes the record when there are none.
func keepFailed(marker string, keys []string) error {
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
