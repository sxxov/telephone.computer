package bridge

import (
	"io"
	"testing"

	"github.com/rs/zerolog"
)

// A test may build a zerolog logger, to capture what bridgev2 logs.
func TestCapture(t *testing.T) { _ = zerolog.New(io.Discard).Hook() }
