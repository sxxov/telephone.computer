// Package upstreamtest names, for a test, the line bridge.Zerolog writes for what bridgev2 and the networks'
// libraries log. It is a package of its own, not bridgetest's, because core/bridge's own tests import bridgetest, so
// bridgetest cannot import core/bridge.
package upstreamtest

import "telephone.computer/core/bridge"

// Line is the end of the line bridge.Zerolog writes, as shared/logging encodes it, for a line bridgev2 or a network's
// code logs at level, slog's name for it ("WARN"): the phrase a test waits for with logtest.Clean in a log that
// bridgev2, whatsmeow or libsignal write to through Zerolog.
func Line(level string) string {
	return `"level":"` + level + `","msg":"` + bridge.UpstreamMessage + `"}`
}
