//go:build !linux

package harden

import (
	"errors"
	"fmt"
	"os"

	"golang.org/x/sys/unix"
)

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
