package bridge_test

import (
	"errors"
	"log/slog"
	"strings"
	"testing"
	"testing/synctest"

	"telephone.computer/core/bridge"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/logging"
)

// What bridgev2 logs through Zerolog keeps its level and nothing else: no message, which can be formatted with an id,
// and no field, an event id's included. An event below the logger's least level, Info, writes no line.
func TestUpstreamLinesKeepTheirLevelAlone(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		out := sink.New(t)
		log := bridge.WrapLog(logging.New(out)).With().Str("portal_id", sink.Sentinel).Logger()
		log.Debug().Str("event_id", sink.Sentinel).Msg("below the least level")
		log.Error().Err(errors.New(sink.Sentinel)).Str("event_id", sink.Sentinel).Msg("Failed to send")
		log.Warn().Msgf("Got receipt from %s", sink.Sentinel)
		log.Info().Msg(sink.Sentinel)
		log.Log().Msg(sink.Sentinel)
		sink.Clean(t, out, sink.FormatLine(slog.LevelError, bridge.UpstreamLogMessage)+"}",
			sink.FormatLine(slog.LevelWarn, bridge.UpstreamLogMessage)+"}",
			sink.FormatLine(slog.LevelInfo, bridge.UpstreamLogMessage)+"}")
		if lines := strings.Count(out.String(), "\n"); lines != 4 {
			t.Errorf("%d lines; want one each for Error, Warn, Info and no level, and none for Debug:\n%s", lines,
				out.String())
		}
	})
}
