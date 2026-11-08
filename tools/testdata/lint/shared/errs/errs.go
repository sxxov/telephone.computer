// Package errs is shared code, which the core runs and can hand an error that wraps a network's: it logs an error by
// its class alone, as the core does.
package errs

import (
	"errors"
	"log/slog"

	"telephone.computer/shared/logging"
)

func Log(logger *slog.Logger) {
	logger.Error("failed", logging.Attr.Err(errors.New("failed"))) // want "forbidigo: .*code the core runs logs an error by its class alone"
}
