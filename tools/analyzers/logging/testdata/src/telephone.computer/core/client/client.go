// Package client is the core's: the server's logging rules are not its own.
package client

import "log/slog"

func Log(logger *slog.Logger, text string) {
	logger.Info(text)
}
