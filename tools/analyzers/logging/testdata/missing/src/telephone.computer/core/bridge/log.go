// Package bridge reaches the zerolog with no New and no Logger.Hook, and the zeroconfig with no Config.Compile, so the
// run on it fails, naming each, rather than refusing nothing.
package bridge

import (
	"io"

	"github.com/rs/zerolog"
	"go.mau.fi/zeroconfig"
)

func WrapLog(w io.Writer) zerolog.Logger { return zerolog.Make(w) }

func Config() zeroconfig.Config { return zeroconfig.Config{} }
