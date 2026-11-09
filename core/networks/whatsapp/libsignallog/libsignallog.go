// Package libsignallog routes libsignal's process-wide logger to the core's. It is a leaf of its own, beside the
// WhatsApp package rather than in it, so that whatsapptest, the fake the WhatsApp package's own tests import, sets the
// logger the same way the core does.
package libsignallog

import (
	"log/slog"

	"github.com/rs/zerolog"
	signal "go.mau.fi/libsignal/logger"

	"telephone.computer/core/bridge"
)

// Setup routes libsignal's logger to logger, through bridge.Zerolog, so each line keeps its level alone. libsignal,
// which whatsmeow's Signal sessions run on, logs to one logger for the process, which prints every line to stdout
// until one is set up, and neither whatsmeow nor mautrix-whatsapp sets one. A line can hold a session's ciphertext,
// keys or record. The core calls it once as it starts, before any login connects.
func Setup(logger *slog.Logger) {
	var l signal.Loggable = levelOnly{bridge.Zerolog(logger)}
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
