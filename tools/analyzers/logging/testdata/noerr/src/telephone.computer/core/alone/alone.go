// Package alone reaches no shared/logging, so the core's rule has nothing to check in it, and its run passes.
package alone

import "log/slog"

func Errors(logger *slog.Logger) {
	logger.Error("failed")
}
