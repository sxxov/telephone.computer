package bridge_test

import (
	"errors"
	"log/slog"
	"strings"
	"testing"
	"testing/synctest"

	"telephone.computer/core/bridge"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/logtest"
)

// What bridgev2 logs through Zerolog keeps its level and nothing else: no message, which can be formatted with an id,
// and no field, an event id's included. An event below the logger's least level, Info, writes no line.
func TestUpstreamLinesKeepTheirLevelAlone(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		out := logtest.New(t)
		log := bridge.Zerolog(logging.New(out)).With().Str("portal_id", logtest.Sentinel).Logger()
		log.Debug().Str("event_id", logtest.Sentinel).Msg("below the least level")
		log.Error().Err(errors.New(logtest.Sentinel)).Str("event_id", logtest.Sentinel).Msg("Failed to send")
		log.Warn().Msgf("Got receipt from %s", logtest.Sentinel)
		log.Info().Msg(logtest.Sentinel)
		log.Log().Msg(logtest.Sentinel)
		logtest.Clean(t, out, logtest.Line(slog.LevelError, bridge.UpstreamMessage)+"}",
			logtest.Line(slog.LevelWarn, bridge.UpstreamMessage)+"}",
			logtest.Line(slog.LevelInfo, bridge.UpstreamMessage)+"}")
		if lines := strings.Count(out.String(), "\n"); lines != 4 {
			t.Errorf("%d lines; want one each for Error, Warn, Info and no level, and none for Debug:\n%s", lines,
				out.String())
		}
	})
}
