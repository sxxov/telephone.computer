// Package chdir resolves a relative path from another folder than the one the process started in. From /dev,
// "fd/../environ" is /proc/self/environ, through /dev/fd's symlink, yet validateonce judges a relative path from /,
// where it is /environ. It imports os renamed, which the ban sees through.
package chdir

import (
	sys "os"
	"syscall"

	"golang.org/x/sys/unix"
)

// Move changes the working directory each way a program can, and opens a path from a folder's descriptor.
func Move(dev *sys.File) {
	_ = sys.Chdir("/dev")                        // want "forbidigo: .*resolves a relative path from another folder"
	_ = dev.Chdir()                              // want "forbidigo: .*resolves a relative path from another folder"
	chdir := sys.Chdir                           // want "forbidigo: .*resolves a relative path from another folder"
	_ = chdir("/dev")                            // a value already reported
	_ = syscall.Chdir("/dev")                    // want "forbidigo: .*resolves a relative path from another folder"
	_ = syscall.Fchdir(int(dev.Fd()))            // want "forbidigo: .*resolves a relative path from another folder"
	_ = unix.Chdir("/dev")                       // want "forbidigo: .*resolves a relative path from another folder"
	_ = unix.Fchdir(int(dev.Fd()))               // want "forbidigo: .*resolves a relative path from another folder"
	_, _ = unix.Openat(0, "fd/../environ", 0, 0) // want "forbidigo: .*resolves a relative path from another folder"
	_, _ = unix.Openat2(0, "fd/../environ", nil) // want "forbidigo: .*resolves a relative path from another folder"
	_, _ = sys.Open("fd/../environ")             // a relative path, judged from /, where it leads nowhere near /proc
}
