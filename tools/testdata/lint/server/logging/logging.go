// Package logging stands for server/logging, the one place that sets slog's default logger.
package logging

import "log/slog"

func SetDefault(logger *slog.Logger) { slog.SetDefault(logger) }

// It logs through slog's default no more than any other server code.
func Default() { slog.Info("default") } // want "forbidigo: .*never through slog's default"
