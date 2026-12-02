package zerologs

import (
	"testing"

	zlog "github.com/rs/zerolog/log"
	"go.mau.fi/zeroconfig"
)

// A product test may import both, as one that captures what bridgev2 logs might.
func TestLog(t *testing.T) { zlog.Print(zeroconfig.Config{}.MinLevel) }
