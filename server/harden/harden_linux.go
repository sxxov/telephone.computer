package harden

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"syscall"

	"golang.org/x/sys/unix"
)

// pipe returns a pipe whose ends are closed on exec, the write end never blocking.
func pipe() (read, write int, err error) {
	var p [2]int
	err = unix.Pipe2(p[:], unix.O_CLOEXEC|unix.O_NONBLOCK)
	return p[0], p[1], err
}

// redirect makes the descriptor to refer to what from does.
func redirect(from, to int) error { return unix.Dup3(from, to, 0) }

// chown hands dir, and everything in it, to id as uid and gid. A symbolic link is changed itself, never what it names.
func chown(dir string, id int) error {
	return filepath.WalkDir(dir, func(path string, _ fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		return os.Lchown(path, id, id)
	})
}

// Process hardens the running process, whose data directory is dir (the package's doc says how). It runs before any
// file in dir is opened, and before the server starts another process.
func Process(dir string) error {
	unix.Umask(umask)
	if err := unix.Setrlimit(unix.RLIMIT_CORE, &unix.Rlimit{}); err != nil {
		return fmt.Errorf("turn core files off: %w", err)
	}
	if os.Geteuid() == 0 {
		if err := chown(dir, User); err != nil {
			return fmt.Errorf("hand the data directory to uid %d: %w", User, err)
		}
		if err := os.Chmod(dir, 0o700); err != nil { // Fly makes the volume's root 0755
			return fmt.Errorf("close the data directory to other users: %w", err)
		}
		// syscall's setgroups, setgid and setuid apply to every thread of a binary without cgo.
		if err := syscall.Setgroups(nil); err != nil {
			return fmt.Errorf("drop root's groups: %w", err)
		}
		if err := syscall.Setgid(User); err != nil {
			return fmt.Errorf("drop root's gid: %w", err)
		}
		if err := syscall.Setuid(User); err != nil {
			return fmt.Errorf("drop root's uid: %w", err)
		}
	}
	ruid, euid, suid := unix.Getresuid()
	rgid, egid, sgid := unix.Getresgid()
	if ruid == 0 || euid == 0 || suid == 0 || rgid == 0 || egid == 0 || sgid == 0 {
		return errors.New("the server still runs as root")
	}
	// After dropping root, whose change of uid resets the flag to the kernel's suid_dumpable. The flag is the whole
	// process's, as its memory is.
	if err := unix.Prctl(unix.PR_SET_DUMPABLE, 0, 0, 0, 0); err != nil {
		return fmt.Errorf("make the process undumpable: %w", err)
	}
	var info unix.Sysinfo_t
	if err := unix.Sysinfo(&info); err != nil {
		return fmt.Errorf("read the machine's swap: %w", err)
	}
	if info.Totalswap != 0 {
		return errors.New("the machine has swap, where the kernel could page what the server holds to disk")
	}
	return nil
}
