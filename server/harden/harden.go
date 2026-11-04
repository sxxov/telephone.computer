// Package harden sets up the server's process before it touches its data, so that what the server holds in memory
// stays there and its files stay its own (RFC §7.4). Process, called first thing at boot, whoever runs the server:
//   - sets the umask to 077, since SQLite creates its files 0644, and RFC §7.4's separate-uid option needs them
//     unreadable to other users;
//   - limits core files to nothing, so no crash writes memory to disk (GOTRACEBACK=crash, which would ask for one, is
//     refused by server/config).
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
// reaches every thread of a Go process, which product code may not make. The flag guards exec, and product code
// starts no process.
//
// Output, called before Process and anything else at boot, leaves standard error to the logger alone and reduces
// whatever else writes to standard output or error to a constant line.
package harden

// User is the uid and gid the server runs as after dropping root: distroless's nonroot, which owns its home,
// /home/nonroot, since the image's `COPY --from` keeps distroless's ownership.
const User = 65532

// umask makes every file and folder the server creates its own alone.
const umask = 0o077
