package start

import (
	"syscall"

	"golang.org/x/sys/unix"
)

// Raw makes system calls by number, which reach fork and execve with no named call.
func Raw() {
	_, _, _ = syscall.Syscall(syscall.SYS_GETPID, 0, 0, 0)                    // want "forbidigo: .*a raw system call can start a process"
	_, _, _ = syscall.Syscall6(syscall.SYS_GETPID, 0, 0, 0, 0, 0, 0)          // want "forbidigo: .*a raw system call can start a process"
	_, _, _ = syscall.Syscall9(syscall.SYS_GETPID, 0, 0, 0, 0, 0, 0, 0, 0, 0) // want "forbidigo: .*a raw system call can start a process"
	_, _, _ = syscall.RawSyscall(syscall.SYS_GETPID, 0, 0, 0)                 // want "forbidigo: .*a raw system call can start a process"
	_, _, _ = syscall.RawSyscall6(syscall.SYS_GETPID, 0, 0, 0, 0, 0, 0)       // want "forbidigo: .*a raw system call can start a process"
	_, _, _ = unix.Syscall(0, 0, 0, 0)                                        // want "forbidigo: .*a raw system call can start a process"
	_, _, _ = unix.Syscall6(0, 0, 0, 0, 0, 0, 0)                              // want "forbidigo: .*a raw system call can start a process"
	_, _, _ = unix.Syscall9(0, 0, 0, 0, 0, 0, 0, 0, 0, 0)                     // want "forbidigo: .*a raw system call can start a process"
	_, _ = unix.SyscallNoError(0, 0, 0, 0)                                    // want "forbidigo: .*a raw system call can start a process"
	_, _, _ = unix.RawSyscall(0, 0, 0, 0)                                     // want "forbidigo: .*a raw system call can start a process"
	_, _, _ = unix.RawSyscall6(0, 0, 0, 0, 0, 0, 0)                           // want "forbidigo: .*a raw system call can start a process"
	_, _ = unix.RawSyscallNoError(0, 0, 0, 0)                                 // want "forbidigo: .*a raw system call can start a process"
	_, _, _ = unix.AllThreadsSyscall(0, 0, 0, 0)                              // want "forbidigo: .*a raw system call can start a process"
	_, _, _ = unix.AllThreadsSyscall6(0, 0, 0, 0, 0, 0, 0)                    // want "forbidigo: .*a raw system call can start a process"
	_ = syscall.Getpid()                                                      // a named call that starts nothing is not raw
	_ = unix.PtraceSyscall(0, 0)                                              // nor is ptrace's, whose name ends in Syscall
}
