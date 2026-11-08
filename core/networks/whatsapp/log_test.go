package whatsapp

import (
	"errors"
	"testing"
	"testing/synctest"

	waLog "go.mau.fi/whatsmeow/util/log"

	"telephone.computer/core/bridge"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/logtest"
)

// whatsmeow logs through the waLog that mautrix-whatsapp builds on each login's zerolog (connector/client.go's
// NewClient), formatting JIDs into its messages: through bridge.Zerolog, a line keeps its level and none of them.
func TestWhatsmeowsLinesKeepNoneOfTheirText(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		out := logtest.New(t)
		log := waLog.Zerolog(bridge.Zerolog(logging.New(out))).Sub("Client")
		log.Warnf("Failed to decrypt message from %s", logtest.Sentinel+"@s.whatsapp.net")
		log.Errorf("Error handling receipt: %v", errors.New(logtest.Sentinel))
		logtest.Clean(t, out, `"level":"WARN","msg":"bridgev2 or a network logged; its text and fields are dropped"}`,
			`"level":"ERROR","msg":"bridgev2 or a network logged; its text and fields are dropped"}`)
	})
}
