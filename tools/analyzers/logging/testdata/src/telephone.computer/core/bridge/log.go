// Package bridge is laid out as core/bridge is. Its log.go builds bridgev2's logger, which drops every event's text
// and fields, with zerolog.New: the rule leaves WrapLog's call alone, and no other in this file.
package bridge

import (
	"io"

	"github.com/rs/zerolog"
)

func WrapLog(w io.Writer) zerolog.Logger { return zerolog.New(w) }

// Another function in the same file is no WrapLog.
func Another(w io.Writer) zerolog.Logger { return zerolog.New(w) } // want `github.com/rs/zerolog.New gives a logger a writer`

// Hooked hands a hook each event's message, which the file's call of New does not make right.
func Hooked(w io.Writer, hook zerolog.Hook) zerolog.Logger {
	return WrapLog(w).Hook(hook) // want `\(github.com/rs/zerolog.Logger\).Hook hands each hook every event's level and message text`
}
