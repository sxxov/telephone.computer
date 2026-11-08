package errs

import (
	"errors"
	"log/slog"
	"testing"

	"telephone.computer/shared/logging"
)

// A core test logs an error by its class alone too.
func TestLog(t *testing.T) {
	slog.Error("failed", logging.Attr.Err(errors.New("failed"))) // want "forbidigo: .*code the core runs logs an error by its class alone"
}
