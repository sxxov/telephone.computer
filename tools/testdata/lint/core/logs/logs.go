// Package logs is the core's: the server's rules on slog's default logger are not its own. The log package's is.
package logs

import (
	"log" // want "depguard: import 'log' is not allowed from list 'logging'"
	"log/slog"
)

func Log() {
	slog.Info("default")
	slog.SetDefault(slog.Default())
	log.Print("the log package")
}
