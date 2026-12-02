// Package harden sets up the server's process before it touches its data, so that what the server holds in memory
// stays there and its files stay its own (RFC §7.4). Apply, called first thing at boot, whoever runs the server:
//   - sets the umask to Umask, since SQLite creates its files 0644, and RFC §7.4's separate-uid option needs them
//     unreadable to other users;
//   - limits core files to nothing, so no crash writes memory to disk.
//
// On Linux it also:
//   - drops root when it starts as root, as on Fly, where the volume is mounted root-owned: it hands the data directory
//     and everything in it to User, closes the directory itself to other users, then takes User's groups, gid and
//     uid, on every thread;
//   - fails the boot while any of its uids or gids is still root's;
//   - marks the process undumpable (PR_SET_DUMPABLE), so the kernel writes no core file even to a piped handler, and
//     no other process of User's may ptrace it or read its memory;
//   - fails the boot on a machine with swap, where the kernel could page what the server holds to disk.
//
// Elsewhere, on a developer's Mac, it refuses to run as root: only Linux drops root itself.
//
// It sets no no_new_privs: prctl sets that flag on one thread, and only a raw system call (syscall.AllThreadsSyscall)
// reaches every thread of a Go process, which product code may not make. The flag guards exec, which product code
// makes once: server/cmd/server's monitor, after Apply, starts the server from its own binary, and the image holds
// no setuid or file-capability program an exec could gain privileges from.
//
// RedirectOutput, called before Apply and anything else at boot, leaves standard error to the logger alone and reduces
// whatever else writes to standard output or error to a constant line.
//
// Trimmed, which server/sentry's New calls when error reports are on, fails unless the binary was built with -trimpath,
// so that a report names each frame's file by its import path.
package harden

import (
	"fmt"
	"syscall"

	"golang.org/x/sys/unix"
)

// User is the uid and gid the server runs as after dropping root: distroless's nonroot, which owns its home,
// /home/nonroot, since the image's `COPY --from` keeps distroless's ownership.
const User = 65532

// Umask makes every file and folder the server creates its own alone: no permission for its group or other users.
const Umask = 0o077

// Apply hardens the running process, whose data directory is dir (the package's doc says how). It runs before any file
// in dir is opened, and before the monitor starts the server, which then never runs as root, and runs Apply again for
// itself. It sets the umask and turns core files off, whoever runs the server, then takes applyPerOS's step: on Linux,
// dropping root and the checks after it; elsewhere, refusing root.
func Apply(dir string) error {
	unix.Umask(Umask)
	if err := unix.Setrlimit(unix.RLIMIT_CORE, &unix.Rlimit{}); err != nil {
		return fmt.Errorf("turn core files off: %w", err)
	}
	return applyPerOS(dir)
}

// Drop makes every thread of the process uid and gid, with no supplementary groups, which only root may do. syscall's
// setgroups, setgid and setuid apply to every thread of a binary without cgo.
func Drop(uid, gid int) error {
	if err := syscall.Setgroups(nil); err != nil {
		return fmt.Errorf("drop root's groups: %w", err)
	}
	if err := syscall.Setgid(gid); err != nil {
		return fmt.Errorf("drop root's gid: %w", err)
	}
	if err := syscall.Setuid(uid); err != nil {
		return fmt.Errorf("drop root's uid: %w", err)
	}
	return nil
}
