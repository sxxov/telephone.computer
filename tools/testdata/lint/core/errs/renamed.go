package errs

import (
	"errors"
	"log/slog"

	logs "telephone.computer/shared/logging"
)

// A call is matched by the package it comes from, so renaming that package gets it no further.
func Renamed(logger *slog.Logger) {
	logger.Error("failed", logs.Attr.Err(errors.New("failed"))) // want "forbidigo: .*code the core runs logs an error by its class alone"
}
