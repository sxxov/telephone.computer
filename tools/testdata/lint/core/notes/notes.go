// Package notes is hand-written: do not edit by hand the code generated beside it. A comment that names generated
// code makes no file generated; only the Go header does, so every rule holds here.
package notes

import (
	"os/exec" // want "depguard: import 'os/exec' is not allowed from list 'processes'"
	"syscall"
)

func Run() {
	_ = exec.Command("true")
	_, _, _ = syscall.RawSyscall(syscall.SYS_GETPID, 0, 0, 0) // want "forbidigo: .*a raw system call can start a process"
}
