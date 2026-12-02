package run

import "syscall"

// A tool makes no raw system call either: it starts commands through tools/internal/command.
func Raw() {
	_, _, _ = syscall.RawSyscall(syscall.SYS_GETPID, 0, 0, 0) // want "forbidigo: .*tools start commands through tools/internal/command"
}
