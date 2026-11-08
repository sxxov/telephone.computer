package whatsapp

import (
	"log/slog"

	"github.com/rs/zerolog"
	signal "go.mau.fi/libsignal/logger"

	"telephone.computer/core/bridge"
)

// LogLibsignal routes libsignal's logger to logger, through bridge.Zerolog, so each line keeps its level alone.
// libsignal, which whatsmeow's Signal sessions run on, logs to one logger for the process, which prints every line to
// stdout until one is set up, and neither whatsmeow nor mautrix-whatsapp sets one. A line can hold a session's
// ciphertext, keys or record. The core calls it once as it starts, before any login connects.
func LogLibsignal(logger *slog.Logger) {
	var l signal.Loggable = libsignalLog{bridge.Zerolog(logger)}
	signal.Setup(&l)
}

// libsignalLog writes each line libsignal logs as a zerolog event of its level alone: its caller and message are never
// read.
type libsignalLog struct{ log zerolog.Logger }

func (l libsignalLog) Debug(string, string)   { l.log.Debug().Send() }
func (l libsignalLog) Info(string, string)    { l.log.Info().Send() }
func (l libsignalLog) Warning(string, string) { l.log.Warn().Send() }
func (l libsignalLog) Error(string, string)   { l.log.Error().Send() }

// Configure names the files whose lines libsignal's own logger prints. No line here keeps its file.
func (l libsignalLog) Configure(string) {}
