// Package logging is laid out as shared/logging is, the one place that sets slog's default logger: the rule leaves it
// that.
package logging

import "log/slog"

func SetDefault(logger *slog.Logger) { slog.SetDefault(logger) }

// It logs through slog's default no more than any other product code.
func Default() { slog.Info("default") } // want "forbidigo: .*never through slog's default"
