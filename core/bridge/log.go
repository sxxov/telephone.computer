package bridge

import (
	"context"
	"log/slog"

	"github.com/rs/zerolog"
)

// UpstreamLogMessage is the message of every line bridgev2 or a network's code logs through Zerolog.
const UpstreamLogMessage = "bridgev2 or a network logged; its text and fields are dropped"

// levels pairs zerolog's levels with slog's, least first.
var levels = []struct {
	zerolog zerolog.Level
	slog    slog.Level
}{
	{zerolog.TraceLevel, slog.LevelDebug - 4},
	{zerolog.DebugLevel, slog.LevelDebug},
	{zerolog.InfoLevel, slog.LevelInfo},
	{zerolog.WarnLevel, slog.LevelWarn},
	{zerolog.ErrorLevel, slog.LevelError},
}

// WrapLog is the logger to give bridgev2.NewBridge, which hands it on through each login's Log to the network's
// connector and client, whatsmeow among them. Each event becomes one line of logger's, at its level, whose message is
// UpstreamMessage: the event's message and every field are dropped unread. bridgev2's fields hold event ids, which
// encode message ids, senders and emoji (ids.go); whatsmeow formats JIDs into its messages, so a message is no
// constant either; and any field can hold an error's text. An event below the least level logger takes is never
// built. bridgev2's logger is built here alone, never with zeroconfig's Compile, which writes files and journald, nor
// given a hook, which would take each event's message: tools/analyzers/logging (zerolog.go) refuses, in product code
// but tests, a zerolog logger given a writer anywhere else, or a hook anywhere.
func WrapLog(logger *slog.Logger) zerolog.Logger {
	least := zerolog.ErrorLevel
	for _, l := range levels {
		if logger.Enabled(context.Background(), l.slog) {
			least = l.zerolog
			break
		}
	}
	return zerolog.New(levelOnly{logger}).Level(least)
}

// levelOnly writes each zerolog event to a slog logger as its level alone.
type levelOnly struct{ logger *slog.Logger }

// Write is an event of no level, which zerolog's Log and Print make: Info.
func (w levelOnly) Write(p []byte) (int, error) { return w.WriteLevel(zerolog.NoLevel, p) }

// WriteLevel logs UpstreamMessage at the event's level, and none of p, the event zerolog encoded.
func (w levelOnly) WriteLevel(level zerolog.Level, p []byte) (int, error) {
	at := slog.LevelInfo
	switch {
	case level == zerolog.NoLevel:
	case level >= zerolog.ErrorLevel:
		at = slog.LevelError
	default:
		for _, l := range levels {
			if l.zerolog == level {
				at = l.slog
			}
		}
	}
	w.logger.Log(context.Background(), at, UpstreamLogMessage)
	return len(p), nil
}
