package client

import (
	"log/slog"

	"telephone.computer/shared/logging"
)

// Each way code the core runs could log an error's text through Attr.LogErr, one case each: selecting it, converting a
// value whose methods include it to an interface an assertion could give it back from, and a type argument whose
// methods include it. reach's own test holds the other forms of each.
type errer interface {
	LogErr(error) slog.Attr
}

// asserted gives LogErr back from its type argument through an assertion, though no value of it is converted.
func asserted[T any](err error) slog.Attr {
	var t T
	return any(t).(errer).LogErr(err)
}

func Errors(logger *slog.Logger, err error) {
	logger.Error("failed", logging.Attr.LogErrClass(err))
	logger.Error("failed", logging.Attr.LogErr(err)) // want `selects logging.Attrs.LogErr, whose error text code the core runs never logs`
	var face errer = logging.Attr                    // want `converts logging.Attrs, whose methods include logging.Attrs.LogErr, to client.errer`
	_ = asserted[logging.Attrs](err)                 // want `instantiates asserted with logging.Attrs, whose methods or its pointer's include logging.Attrs.LogErr`
	_ = face
}
