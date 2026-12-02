// Package errs is shared code, which the server runs as well as the core: it is held to every one of the server's
// logging rules, and to logging an error by its class, as the core is.
package errs

import (
	"log/slog"

	"telephone.computer/shared/logging"
)

type embedded struct{ logging.Attrs }

func Log(logger *slog.Logger, text string, err error) {
	logger.Info(text) // want `the message Info logs is no constant`
	logger.Error("failed", logging.Attr.LogErrClass(err))
	logger.Error("failed", embedded{}.LogErr(err)) // want `selects logging.Attrs.LogErr`
	var anything any = logging.Attr                // want `converts logging.Attrs, whose methods include logging.Attrs.LogErr, to any`
	_ = anything
}
