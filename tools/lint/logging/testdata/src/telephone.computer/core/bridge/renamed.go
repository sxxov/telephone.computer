package bridge

import (
	"os"

	zl "github.com/rs/zerolog"
)

// A call is judged by the function it calls, so renaming zerolog gets it no further.
func Renamed() { _ = zl.New(os.Stderr) } // want `github.com/rs/zerolog.New gives a logger a writer`
