// Package unix stands in for golang.org/x/sys/unix's file calls.
package unix

const (
	O_WRONLY = 0x1
	O_CREAT  = 0x200
)

func Open(path string, mode int, perm uint32) (int, error) { return 0, nil }

func Write(fd int, p []byte) (int, error) { return len(p), nil }
