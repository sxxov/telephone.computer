package fixture

import (
	"bufio"
	"os"
	"path/filepath"
	"syscall"
	"testing"
)

// trapsTerm is a shell that writes "ready" to $2 once it traps SIGTERM, and on SIGTERM writes "cleaned" to $1 and
// exits 0, as a build that cleans up on the way out does. It waits in short foreground sleeps, so no child outlives
// it holding its output open; the trap runs once the current one ends.
const trapsTerm = `trap 'echo cleaned > "$1"; exit 0' TERM; echo ready > "$2"; while :; do sleep 0.1; done`

// MakeTermTrap returns a command that traps SIGTERM, a function that blocks until the command has trapped it, and one
// that reports whether the command cleaned up after it. The test starts the command, waits until it is ready, sends
// or has its code send SIGTERM, and asks whether the command was let clean up.
//
// The ready fifo is open to read before the command starts, so neither end's open waits for the other. On macOS a
// blocking open of a fifo can miss its other end for good: a signal that reaches the reader as it wakes (a child's
// SIGCHLD, say) restarts its open, and a writer that has written and closed meanwhile never comes back. It is opened
// read-write, as macOS and Linux both allow (POSIX leaves it undefined), so that it opens at once and never reads
// end-of-file before the command writes.
func MakeTermTrap(t testing.TB) (args []string, ready func(), cleaned func() bool) {
	t.Helper()
	dir := t.TempDir()
	marker, fifo := filepath.Join(dir, "marker"), filepath.Join(dir, "ready")
	if err := syscall.Mkfifo(fifo, 0o600); err != nil {
		t.Fatal(err)
	}
	reader, err := os.OpenFile(fifo, os.O_RDWR, 0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = reader.Close() })
	ready = func() {
		line, err := bufio.NewReader(reader).ReadString('\n') // blocks until the shell writes it
		if err != nil || line != "ready\n" {
			t.Fatalf("the command wrote %q to its ready fifo, %v; want ready", line, err)
		}
	}
	cleaned = func() bool {
		data, err := os.ReadFile(marker)
		return err == nil && string(data) == "cleaned\n"
	}
	return []string{"sh", "-c", trapsTerm, "sh", marker, fifo}, ready, cleaned
}
