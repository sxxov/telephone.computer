// Package logs is the server's, which like all product code builds no zerolog logger either. Its file is named as
// bridge.WrapLog's is, which leaves it no exemption: that is core/bridge's log.go alone.
package logs

import (
	"os"

	"github.com/rs/zerolog"
)

func Zerolog() { _ = zerolog.New(os.Stderr) } // want `github.com/rs/zerolog.New gives a logger a writer`
