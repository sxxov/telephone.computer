// Package unix declares the golang.org/x/sys/unix calls the lint fixture calls, whatever the platform: Exec, its one
// call that starts a process (it has no ForkExec), its raw system calls, which can start one by number, and the calls
// that resolve a relative path from another folder than the one the process started in.
package unix

import "syscall"

func Exec(argv0 string, argv []string, envv []string) error { return nil }

func Syscall(trap, a1, a2, a3 uintptr) (r1, r2 uintptr, err syscall.Errno) { return 0, 0, 0 }

func Syscall6(trap, a1, a2, a3, a4, a5, a6 uintptr) (r1, r2 uintptr, err syscall.Errno) {
	return 0, 0, 0
}

func Syscall9(num, a1, a2, a3, a4, a5, a6, a7, a8, a9 uintptr) (r1, r2 uintptr, err syscall.Errno) {
	return 0, 0, 0
}

func SyscallNoError(trap, a1, a2, a3 uintptr) (r1, r2 uintptr) { return 0, 0 }

func RawSyscall(trap, a1, a2, a3 uintptr) (r1, r2 uintptr, err syscall.Errno) { return 0, 0, 0 }

func RawSyscall6(trap, a1, a2, a3, a4, a5, a6 uintptr) (r1, r2 uintptr, err syscall.Errno) {
	return 0, 0, 0
}

func RawSyscallNoError(trap, a1, a2, a3 uintptr) (r1, r2 uintptr) { return 0, 0 }

func AllThreadsSyscall(trap, a1, a2, a3 uintptr) (r1, r2 uintptr, err syscall.Errno) { return 0, 0, 0 }

func AllThreadsSyscall6(trap, a1, a2, a3, a4, a5, a6 uintptr) (r1, r2 uintptr, err syscall.Errno) {
	return 0, 0, 0
}

func PtraceSyscall(pid int, signal int) error { return nil }

func Chdir(path string) error { return nil }

func Fchdir(fd int) error { return nil }

func Openat(dirfd int, path string, flags int, mode uint32) (fd int, err error) { return 0, nil }

func Openat2(dirfd int, path string, how *OpenHow) (fd int, err error) { return 0, nil }

type OpenHow struct{ Flags, Mode, Resolve uint64 }
