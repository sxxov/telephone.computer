package fixture

import (
	"os"
	"path/filepath"
	"syscall"
	"testing"
)

// trapsTerm is a shell that writes "ready" to $2 once it traps SIGTERM, and on SIGTERM writes "cleaned" to $1 and
// exits 0, as a build that cleans up on the way out does. It waits in short foreground sleeps, so no child outlives
// it holding its output open; the trap runs once the current one ends.
const trapsTerm = `trap 'echo cleaned > "$1"; exit 0' TERM; echo ready > "$2"; while :; do sleep 0.1; done`

// TrapsTerm returns a command that traps SIGTERM, a function that blocks until the command has trapped it, and one
// that reports whether the command cleaned up after it. The test starts the command, waits until it is ready, sends
// or has its code send SIGTERM, and asks whether the command was let clean up.
func TrapsTerm(t testing.TB) (args []string, ready func(), cleaned func() bool) {
	t.Helper()
	dir := t.TempDir()
	marker, fifo := filepath.Join(dir, "marker"), filepath.Join(dir, "ready")
	if err := syscall.Mkfifo(fifo, 0o600); err != nil {
		t.Fatal(err)
	}
	ready = func() {
		if _, err := os.ReadFile(fifo); err != nil { // blocks until the shell writes it
			t.Fatal(err)
		}
	}
	cleaned = func() bool {
		data, err := os.ReadFile(marker)
		return err == nil && string(data) == "cleaned\n"
	}
	return []string{"sh", "-c", trapsTerm, "sh", marker, fifo}, ready, cleaned
}
