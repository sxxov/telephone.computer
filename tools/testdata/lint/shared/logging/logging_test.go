package logging

import (
	"errors"
	"log/slog"
	"testing"

	logs "telephone.computer/shared/logging"
)

// shared/logging's own tests check what Attr.Err logs.
func TestErr(t *testing.T) {
	slog.Error("failed", logs.Attr.Err(errors.New("failed")))
}
