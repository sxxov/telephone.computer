// Package passes is the machine's store of check passes (tools/cmd/reuse): a record for each key whose run passed, in
// one folder of the repository's shared git folder beside the heavy slots, so every worktree reuses every other's.
// A record holds the key, the task and the time, never a run's output or what it built, so the store
// stays a few bytes a pass on a disk that swap shares.
package passes

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"

	"telephone.computer/tools/internal/lock"
)

// OffVar switched off makes reuse run every command, reading and writing no pass: the gate and the nightly set it
// for every step (tools/internal/steps), so what guards main never stands on a pass an input list may have missed.
const OffVar = "TELEPHONE_REUSE"

// Off is OffVar's value that switches reuse off.
const Off = "off"

// keepFor is how long a record stays: a pass older than a week is from a tree no builder is likely to check again.
const keepFor = 7 * 24 * time.Hour

// Store is a folder of passes, a record and a lock file a key.
type Store struct {
	Dir string
	Now func() time.Time
}

// Pass is one record: Key passed as Task's run, at Time. Only a pass is recorded, so a record holds no exit code.
type Pass struct {
	Key  string    `json:"key"`
	Task string    `json:"task"`
	Time time.Time `json:"time"`
}

// FindMachineStore returns this Mac's store, in the repository's shared git folder gitDir.
func FindMachineStore(gitDir string) Store {
	return Store{Dir: filepath.Join(gitDir, "passes"), Now: time.Now}
}

// Find returns key's pass, and whether the store holds one. A record it cannot read is no pass.
func (s Store) Find(key string) (Pass, bool) {
	data, err := os.ReadFile(s.recordPath(key))
	if err != nil {
		return Pass{}, false
	}
	var pass Pass
	if json.Unmarshal(data, &pass) != nil || pass.Key != key {
		return Pass{}, false
	}
	return pass, true
}

// Record writes task's pass of key, whole or not at all, so a reader never finds half a record.
func (s Store) Record(key, task string) error {
	if err := os.MkdirAll(s.Dir, 0o755); err != nil {
		return err
	}
	data, err := json.Marshal(Pass{Key: key, Task: task, Time: s.Now().UTC().Truncate(time.Second)})
	if err != nil {
		return err
	}
	temp, err := os.CreateTemp(s.Dir, key+".*.writing")
	if err != nil {
		return err
	}
	_, err = temp.Write(append(data, '\n'))
	if err = errors.Join(err, temp.Close()); err == nil {
		err = os.Rename(temp.Name(), s.recordPath(key))
	}
	if err != nil {
		return errors.Join(err, os.Remove(temp.Name()))
	}
	return nil
}

// Join takes key's lock for holder, so a second run of the same inputs waits for the first's answer instead of
// running beside it. It calls waiting with what the holder wrote before it blocks.
func (s Store) Join(key, holder string, waiting func(holder string)) (*lock.Lock, error) {
	if err := os.MkdirAll(s.Dir, 0o755); err != nil {
		return nil, err
	}
	return lock.Acquire(filepath.Join(s.Dir, key+".lock"), holder, waiting)
}

// Prune removes the records, lock files and unfinished writes older than a week, once a day: it reads the whole
// folder, so it waits a day after the last prune its stamp file holds. A lock file removed while a run opens it costs
// at most a second run of the same inputs beside it, never a wrong pass.
func (s Store) Prune() error {
	stamp := filepath.Join(s.Dir, "pruned")
	if info, err := os.Stat(stamp); err == nil && s.Now().Sub(info.ModTime()) < 24*time.Hour {
		return nil
	}
	if err := os.WriteFile(stamp, nil, 0o644); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	if err := os.Chtimes(stamp, s.Now(), s.Now()); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	entries, err := os.ReadDir(s.Dir)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	var errs []error
	for _, entry := range entries {
		if !strings.HasSuffix(entry.Name(), ".pass") && !strings.HasSuffix(entry.Name(), ".lock") &&
			!strings.HasSuffix(entry.Name(), ".writing") {
			continue
		}
		info, err := entry.Info()
		if err != nil || s.Now().Sub(info.ModTime()) < keepFor {
			continue
		}
		if err := os.Remove(filepath.Join(s.Dir, entry.Name())); err != nil && !errors.Is(err, fs.ErrNotExist) {
			errs = append(errs, err)
		}
	}
	if len(errs) > 0 {
		return fmt.Errorf("pruning %s: %w", s.Dir, errors.Join(errs...))
	}
	return nil
}

func (s Store) recordPath(key string) string { return filepath.Join(s.Dir, key+".pass") }
