// Package run is a tool's, which is no product code: it may build a zerolog logger.
package run

import (
	"os"

	"github.com/rs/zerolog"
)

func Log() { _ = zerolog.New(os.Stderr).Hook() }
