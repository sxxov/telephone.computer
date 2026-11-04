//go:build !linux

package harden

import (
	"errors"
	"fmt"
	"os"

	"golang.org/x/sys/unix"
)

// pipe returns a pipe whose ends are closed on exec, the write end never blocking.
func pipe() (read, write int, err error) {
	var p [2]int
	if err := unix.Pipe(p[:]); err != nil {
		return 0, 0, err
	}
	unix.CloseOnExec(p[0])
	unix.CloseOnExec(p[1])
	if err := unix.SetNonblock(p[1], true); err != nil {
		return 0, 0, errors.Join(err, unix.Close(p[0]), unix.Close(p[1]))
	}
	return p[0], p[1], nil
}

// redirect makes the descriptor to refer to what from does.
func redirect(from, to int) error { return unix.Dup2(from, to) }

// Process hardens the running process, whose data directory is dir (the package's doc says how). It runs before any
// file in dir is opened, and before the server starts another process. Here it never touches dir: only Linux drops
// root, which hands dir to User first.
func Process(_ string) error {
	unix.Umask(umask)
	if err := unix.Setrlimit(unix.RLIMIT_CORE, &unix.Rlimit{}); err != nil {
		return fmt.Errorf("turn core files off: %w", err)
	}
	if os.Geteuid() == 0 {
		return errors.New("run the server as a user other than root: it drops root itself only on Linux")
	}
	return nil
}
