// Package errs is shared code, which the core runs too: it is held to logging an error by its class, as the core is,
// and to no other of the server's logging rules.
package errs

import (
	"log/slog"

	"telephone.computer/shared/logging"
)

type embedded struct{ logging.Attrs }

func Log(logger *slog.Logger, text string, err error) {
	logger.Info(text)
	logger.Error("failed", logging.Attr.ErrClass(err))
	logger.Error("failed", embedded{}.Err(err)) // want `selects logging.Attrs.Err`
	var anything any = logging.Attr             // want `converts logging.Attrs, whose methods include logging.Attrs.Err, to any`
	_ = anything
}
