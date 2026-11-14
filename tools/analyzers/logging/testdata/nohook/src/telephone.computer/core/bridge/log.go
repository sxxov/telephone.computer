// Package bridge reaches the zerolog with no Logger.Hook, so the run on it fails rather than refusing nothing.
package bridge

import (
	"io"

	"github.com/rs/zerolog"
)

func Zerolog(w io.Writer) zerolog.Logger { return zerolog.New(w) }
