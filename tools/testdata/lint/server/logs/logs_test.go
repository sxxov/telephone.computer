package logs

import (
	"log"
	"log/slog"
	"testing"
)

// A test may log through the log package and slog's default, and set it, to prove what the server's logger does with
// what other code logs.
func TestDefault(t *testing.T) {
	previous := slog.Default()
	t.Cleanup(func() { slog.SetDefault(previous) })
	slog.Info("other code")
	log.Print("other code")
}
