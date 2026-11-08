// Package client is the core's: the server's logging rules are not its own, but for an error's text (errs.go).
package client

import "log/slog"

func Log(logger *slog.Logger, text string) {
	logger.Info(text)
}
