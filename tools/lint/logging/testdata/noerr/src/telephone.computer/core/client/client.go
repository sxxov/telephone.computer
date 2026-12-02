// Package client reaches the renamed shared/logging, so the run on it fails rather than refusing nothing.
package client

import (
	"log/slog"

	"telephone.computer/shared/logging"
)

func Errors(logger *slog.Logger, err error) {
	logger.Error("failed", logging.Attr.LogText(err))
}
