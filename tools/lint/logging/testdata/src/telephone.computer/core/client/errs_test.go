package client

import (
	"errors"
	"log/slog"
	"testing"

	"telephone.computer/shared/logging"
)

// A test the core runs is held to its errors' class too, as the rest of the core is.
func TestErrors(t *testing.T) {
	slog.New(slog.DiscardHandler).Error("failed", logging.Attr.LogErr(errors.New("failed"))) // want `selects logging.Attrs.LogErr`
}
