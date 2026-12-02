package chdir

import "syscall"

// Open opens a path from a folder's descriptor with the standard library's Linux-only call.
func Open(dev int) {
	_, _ = syscall.Openat(dev, "fd/../environ", 0, 0) // want "forbidigo: .*resolves a relative path from another folder"
}
