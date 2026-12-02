// Package unix stands for golang.org/x/sys/unix: its descriptors' constants and a few of its functions, with the
// parameters' names it gives them on Linux.
package unix

const (
	Stdin  = 0
	Stdout = 1
	Stderr = 2
)

const (
	AF_UNIX     = 1
	SOCK_STREAM = 1
)

func Write(fd int, p []byte) (int, error) { return len(p), nil }

func Dup2(oldfd int, newfd int) error { return nil }

func Dup3(oldfd int, newfd int, flags int) error { return nil }

func FcntlInt(fd uintptr, cmd, arg int) (int, error) { return 0, nil }

func Socket(domain, typ, proto int) (int, error) { return 3, nil }

func Writev(fd int, iovs [][]byte) (int, error) { return 0, nil }
