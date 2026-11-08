// Package errs is core code: it logs an error by its class alone, never by its text.
package errs

import (
	"errors"
	"log/slog"

	"telephone.computer/shared/logging"
)

func Log(logger *slog.Logger) {
	err := errors.New("failed")
	logger.Error("failed", logging.Attr.Err(err)) // want "forbidigo: .*code the core runs logs an error by its class alone"
	byValue := logging.Attrs{}.Err                // want "forbidigo: .*code the core runs logs an error by its class alone"
	logger.Error("failed", byValue(err), logging.Attr.ErrClass(err))
}
