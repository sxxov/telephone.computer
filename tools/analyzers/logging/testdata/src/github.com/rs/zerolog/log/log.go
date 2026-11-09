// Package log declares github.com/rs/zerolog/log's global logger, which writes to stderr, and a call through it.
package log

import (
	"os"

	"github.com/rs/zerolog"
)

var Logger = zerolog.New(os.Stderr)

func Print(v ...any) {}
