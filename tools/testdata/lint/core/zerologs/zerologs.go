// Package zerologs is product code: it imports neither zerolog/log's global logger nor zeroconfig, since bridgev2's
// logger is bridge.Zerolog's alone.
package zerologs

import (
	zlog "github.com/rs/zerolog/log" // want "depguard: import 'github.com/rs/zerolog/log' is not allowed from list 'zerolog'"
	"go.mau.fi/zeroconfig"           // want "depguard: import 'go.mau.fi/zeroconfig' is not allowed from list 'zerolog'"
)

func Log(config zeroconfig.Config) { zlog.Print(config.MinLevel) }
