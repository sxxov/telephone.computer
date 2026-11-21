// Package zerologs is a tool's, outside product code, which may import zerolog/log and zeroconfig.
package zerologs

import (
	zlog "github.com/rs/zerolog/log"
	"go.mau.fi/zeroconfig"
)

func Log(config zeroconfig.Config) { zlog.Print(config.MinLevel) }
