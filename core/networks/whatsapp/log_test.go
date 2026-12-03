package whatsapp

import (
	"errors"
	"log/slog"
	"testing"
	"testing/synctest"

	waLog "go.mau.fi/whatsmeow/util/log"

	"telephone.computer/core/bridge"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/logging"
)

// whatsmeow logs through the waLog that mautrix-whatsapp builds on each account's zerolog (connector/client.go's
// NewClient), formatting JIDs into its messages: through bridge.WrapLog, a line keeps its level and none of them.
func TestWhatsmeowsLinesKeepNoneOfTheirText(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		out := sink.New(t)
		log := waLog.Zerolog(bridge.WrapLog(logging.New(out))).Sub("Client")
		log.Warnf("Failed to decrypt message from %s", sink.Sentinel+"@s.whatsapp.net")
		log.Errorf("Error handling receipt: %v", errors.New(sink.Sentinel))
		sink.Clean(t, out, sink.FormatLine(slog.LevelWarn, bridge.UpstreamLogMessage)+"}",
			sink.FormatLine(slog.LevelError, bridge.UpstreamLogMessage)+"}")
	})
}
