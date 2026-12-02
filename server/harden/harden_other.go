//go:build !linux

package harden

import (
	"errors"
	"os"

	"golang.org/x/sys/unix"
)

// openPipe returns a pipe whose ends are closed on exec, the write end never blocking.
func openPipe() (read, write int, err error) {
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

// applyPerOS takes Apply's step off Linux: it refuses root. It never touches the data directory: only Linux drops
// root, which hands the directory to User first.
func applyPerOS(string) error {
	if os.Geteuid() == 0 {
		return errors.New("run the server as a user other than root: it drops root itself only on Linux")
	}
	return nil
}
