// Package errs is server code, whose errors the server builds: the core's rule leaves its Err alone.
package errs

import (
	"errors"
	"log/slog"

	"telephone.computer/shared/logging"
)

func Log(logger *slog.Logger) {
	logger.Error("failed", logging.Attr.Err(errors.New("failed")))
}
