// Package logs is the core's: it is held to slog's default logger as the server is, and to the log package's ban.
package logs

import (
	"log" // want "depguard: import 'log' is not allowed from list 'logging'"
	"log/slog"
)

func Log() {
	slog.Info("default") // want "forbidigo: .*never through slog's default"
	slog.SetDefault(nil) // want "forbidigo: .*only logging.SetDefault sets slog's default"
	log.Print("the log package")
}
