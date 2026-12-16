// Package libsignal routes libsignal's process-wide logger to the core's. It is a leaf of its own, beside the
// WhatsApp package rather than in it, so that core/replay/player, which plays WhatsApp's servers to the WhatsApp
// package's own tests, sets the logger the same way the core does.
package libsignal

import (
	"github.com/rs/zerolog"
	signal "go.mau.fi/libsignal/logger"
)

// RouteLogger routes libsignal's logger to log, a bridge's (bridge.WrapLog), so each line keeps its level alone.
// libsignal, which whatsmeow's Signal sessions run on, logs to one logger for the process, which prints every line to
// stdout until one is set up, and neither whatsmeow nor mautrix-whatsapp sets one. A line can hold a session's
// ciphertext, keys or record. The WhatsApp network's connector calls it as its bridge is built, before any account
// connects.
func RouteLogger(log zerolog.Logger) {
	var l signal.Loggable = levelOnly{log}
	signal.Setup(&l)
}

// levelOnly writes each line libsignal logs as a zerolog event of its level alone: its caller and message are never
// read.
type levelOnly struct{ log zerolog.Logger }

func (l levelOnly) Debug(string, string)   { l.log.Debug().Send() }
func (l levelOnly) Info(string, string)    { l.log.Info().Send() }
func (l levelOnly) Warning(string, string) { l.log.Warn().Send() }
func (l levelOnly) Error(string, string)   { l.log.Error().Send() }

// Configure names the files whose lines libsignal's own logger prints. No line here keeps its file.
func (l levelOnly) Configure(string) {}
