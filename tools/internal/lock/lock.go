// Package lock holds the machine-wide locks: the one the gate and the nightly take, so two of them queue instead of
// overloading the Mac, and the slots every heavy job takes (Heavy). Each is an flock on a file: the kernel drops it
// when its holder exits, however it exits, so no lock goes stale.
package lock

import (
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// File is the lock's name in the repository's shared git folder (its --git-common-dir), so the gates and nightlies
// of every worktree queue on one file.
const File = "gate.lock"

// Lock is a held lock. Path is its file; a slot held further up the process tree has no file of its own.
type Lock struct {
	Path string
	file *os.File
}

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
	return claim(file, path, holder)
}

// claim writes holder into the lock file it has just locked.
func claim(file *os.File, path, holder string) (*Lock, error) {
	if err := file.Truncate(0); err != nil {
		return nil, errors.Join(err, file.Close())
	}
	if _, err := file.WriteAt([]byte(holder+"\n"), 0); err != nil {
		return nil, errors.Join(err, file.Close())
	}
	return &Lock{Path: path, file: file}, nil
}

// Release clears the holder and lets the next waiter in. A slot held further up is that holder's to release.
func (l *Lock) Release() error {
	if l.file == nil {
		return nil
	}
	return errors.Join(l.file.Truncate(0), syscall.Flock(int(l.file.Fd()), syscall.LOCK_UN), l.file.Close())
}

// DescribeHolder describes this process for the lock file: its pid, when it took the lock, its folder and its command.
func DescribeHolder() string { return DescribeCommandHolder(os.Args) }

// DescribeCommandHolder describes this process as DescribeHolder does, as running command, such as the job a wrapper
// runs.
func DescribeCommandHolder(command []string) string {
	dir, err := os.Getwd()
	if err != nil {
		dir = "?"
	}
	return fmt.Sprintf("pid %d since %s in %s: %s", os.Getpid(), time.Now().Format(time.TimeOnly), dir,
		strings.Join(command, " "))
}

// CountFree returns the bytes free to this user on the disk that holds dir, as df's Avail column counts them.
func CountFree(dir string) (uint64, error) {
	var stat syscall.Statfs_t
	if err := syscall.Statfs(dir, &stat); err != nil {
		return 0, fmt.Errorf("free space on %s: %w", dir, err)
	}
	return stat.Bavail * uint64(stat.Bsize), nil
}

// FormatGiB writes bytes in GiB to a tenth.
func FormatGiB(bytes uint64) string {
	return strconv.FormatFloat(float64(bytes)/(1<<30), 'f', 1, 64) + " GiB"
}
