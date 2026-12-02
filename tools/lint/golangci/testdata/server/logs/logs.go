// Package logs is the server's code: it logs through the *slog.Logger it is given, never through the log package or
// slog's default logger, renamed or not.
package logs

import (
	"context"
	"log" // want "depguard: import 'log' is not allowed from list 'logging'"
	"log/slog"
)

func Log(ctx context.Context, logger *slog.Logger) {
	logger.Info("given")
	logger.WarnContext(ctx, "given")
	logger.Log(ctx, slog.LevelError, "given")
	_ = slog.New(logger.Handler()).With(slog.String("k", "v"))
	log.Print("the log package")

	slog.Debug("default")                         // want "forbidigo: .*never through slog's default"
	slog.InfoContext(ctx, "default")              // want "forbidigo: .*never through slog's default"
	slog.Warn("default")                          // want "forbidigo: .*never through slog's default"
	slog.ErrorContext(ctx, "default")             // want "forbidigo: .*never through slog's default"
	slog.Log(ctx, slog.LevelInfo, "default")      // want "forbidigo: .*never through slog's default"
	slog.LogAttrs(ctx, slog.LevelInfo, "default") // want "forbidigo: .*never through slog's default"
	slog.Default().Info("default")                // want "forbidigo: .*never through slog's default"
	info := slog.Info                             // want "forbidigo: .*never through slog's default"
	info("a function value")
	slog.SetDefault(logger) // want "forbidigo: .*only logging.SetDefault sets slog's default"
}
