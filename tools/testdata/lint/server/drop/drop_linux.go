package drop

import (
	"os/exec" // want "depguard: import 'os/exec' is not allowed from list 'processes'"
	"syscall"
)

// Drop uses the banned routes in a file only the Linux build compiles, the standard library's Linux-only raw calls
// among them.
func Drop() {
	_ = exec.Command("true").Run()
	_, _, _ = syscall.RawSyscall(syscall.SYS_GETPID, 0, 0, 0)                     // want "forbidigo: .*a raw system call can start a process"
	_, _, _ = syscall.AllThreadsSyscall(syscall.SYS_SETUID, 0, 0, 0)              // want "forbidigo: .*a raw system call can start a process"
	_, _, _ = syscall.AllThreadsSyscall6(syscall.SYS_SETRESUID, 0, 0, 0, 0, 0, 0) // want "forbidigo: .*a raw system call can start a process"
}
