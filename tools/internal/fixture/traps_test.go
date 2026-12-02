package fixture_test

import (
	"os"
	"syscall"
	"testing"

	"telephone.computer/tools/internal/fixture"
)

// The command's ready line needs no meeting of the two ends: the fixture holds the fifo open to read from the start,
// so a writer opens it at once, writes and leaves, and ready still reads the line. A blocking open of a fifo on macOS
// misses a writer that comes and goes while a signal reaches the reader, and then waits for the next one forever.
func TestTrapsTermsReadyLineNeedsNoMeeting(t *testing.T) {
	t.Parallel()
	args, ready, _ := fixture.MakeTermTrap(t)
	fifo := args[len(args)-1]
	writer, err := os.OpenFile(fifo, os.O_WRONLY|syscall.O_NONBLOCK, 0) // ENXIO while no reader holds it open
	if err != nil {
		t.Fatalf("the command's write would wait for the test to read: %v", err)
	}
	if _, err := writer.WriteString("ready\n"); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	ready()
}
