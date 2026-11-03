// Package lock is the machine-wide lock heavy runs take, so two gates or nightlies queue instead of overloading the
// Mac. It is an flock on one file: the kernel drops it when its holder exits, however it exits, so no lock goes stale.
package lock

import (
	"errors"
	"fmt"
	"os"
	"strings"
	"syscall"
	"time"
)

// File is the lock's name in the repository's shared git folder (its --git-common-dir), so the gates and nightlies
// of every worktree queue on one file.
const File = "gate.lock"

// Lock is a held lock.
type Lock struct{ file *os.File }

// Acquire takes the lock at path, blocking while another process holds it. Before it blocks, it calls waiting with
// what the holder wrote about itself. Once it holds the lock it writes holder in its place.
func Acquire(path, holder string, waiting func(holder string)) (*Lock, error) {
	file, err := os.OpenFile(path, os.O_RDWR|os.O_CREATE, 0o644)
	if err != nil {
		return nil, err
	}
	err = syscall.Flock(int(file.Fd()), syscall.LOCK_EX|syscall.LOCK_NB)
	if errors.Is(err, syscall.EWOULDBLOCK) {
		if waiting != nil {
			current, _ := os.ReadFile(path)
			waiting(strings.TrimSpace(string(current)))
		}
		err = syscall.Flock(int(file.Fd()), syscall.LOCK_EX)
	}
	if err != nil {
		return nil, errors.Join(fmt.Errorf("lock %s: %w", path, err), file.Close())
	}
	if err := file.Truncate(0); err != nil {
		return nil, errors.Join(err, file.Close())
	}
	if _, err := file.WriteAt([]byte(holder+"\n"), 0); err != nil {
		return nil, errors.Join(err, file.Close())
	}
	return &Lock{file: file}, nil
}

// Release clears the holder and lets the next waiter in.
func (l *Lock) Release() error {
	return errors.Join(l.file.Truncate(0), syscall.Flock(int(l.file.Fd()), syscall.LOCK_UN), l.file.Close())
}

// Holder describes this process for the lock file: its pid, when it took the lock, its folder and its command.
func Holder() string {
	dir, err := os.Getwd()
	if err != nil {
		dir = "?"
	}
	return fmt.Sprintf("pid %d since %s in %s: %s", os.Getpid(), time.Now().Format(time.TimeOnly), dir,
		strings.Join(os.Args, " "))
}
