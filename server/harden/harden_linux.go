package harden

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"

	"golang.org/x/sys/unix"
)

// openPipe returns a pipe whose ends are closed on exec, the write end never blocking.
func openPipe() (read, write int, err error) {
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

// applyPerOS takes Apply's step on Linux: it drops root when the process starts as root, handing dir to User first,
// then fails while any of its uids or gids is root's, makes the process undumpable, and fails on a machine with swap.
func applyPerOS(dir string) error {
	if os.Geteuid() == 0 {
		if err := chown(dir, User); err != nil {
			return fmt.Errorf("hand the data directory to uid %d: %w", User, err)
		}
		if err := os.Chmod(dir, 0o700); err != nil { // Fly makes the volume's root 0755
			return fmt.Errorf("close the data directory to other users: %w", err)
		}
		if err := Drop(User, User); err != nil {
			return err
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
