package chat

import (
	"os"
	"syscall"

	"golang.org/x/sys/unix"
)

// Descriptors 1 and 2 are standard output and error, named or as numbers.
func Descriptors(m Message, fd int) {
	p := []byte(m.Text)
	_, _ = syscall.Write(syscall.Stderr, p)        // want `^syscall\.Stderr writes to standard output or error`
	_, _ = syscall.Write(2, p)                     // want `^syscall\.Write's fd is descriptor 2, standard error, which the binds send`
	_, _ = unix.Write(unix.Stdout, p)              // want `^golang\.org/x/sys/unix\.Stdout writes`
	_, _ = unix.Write(1, p)                        // want `^golang\.org/x/sys/unix\.Write's fd is descriptor 1, standard output`
	_ = os.NewFile(2, "log")                       // want `^os\.NewFile's fd is descriptor 2`
	_ = os.NewFile(uintptr(syscall.Stdout), "log") // want `^syscall\.Stdout writes`
	const errors = 1 + 1
	_ = os.NewFile(errors, "log")      // want `^os\.NewFile's fd is descriptor 2`
	_ = unix.Dup2(2, fd)               // want `^golang\.org/x/sys/unix\.Dup2's oldfd is descriptor 2`
	_ = unix.Dup2(fd, 1)               // want `^golang\.org/x/sys/unix\.Dup2's newfd is descriptor 1`
	_ = unix.Dup3(fd, 2, 0)            // want `^golang\.org/x/sys/unix\.Dup3's newfd is descriptor 2`
	_, _ = unix.FcntlInt(2, 0, 3)      // want `^golang\.org/x/sys/unix\.FcntlInt's fd is descriptor 2`
	_, _ = unix.Writev(2, [][]byte{p}) // want `^golang\.org/x/sys/unix\.Writev's fd is descriptor 2`
	_ = syscall.Dup2(fd, 2)            // want `^syscall\.Dup2's to is descriptor 2`
	_, _ = syscall.Dup(1)              // want `^syscall\.Dup's fd is descriptor 1`
}

// Another descriptor, a descriptor held in a variable, and a 1 or a 2 that is no descriptor are not reported.
func Others(m Message, fd int) {
	p := []byte(m.Text)
	_, _ = syscall.Write(fd, p)
	_, _ = unix.Write(3, p)
	_ = os.NewFile(0, "in")
	_, _ = unix.Socket(unix.AF_UNIX, unix.SOCK_STREAM, 0)
	_, _ = unix.Socket(1, 1, 0)
	_ = syscall.Kill(1, 2)
	_ = os.Chmod("file", 2)
}
