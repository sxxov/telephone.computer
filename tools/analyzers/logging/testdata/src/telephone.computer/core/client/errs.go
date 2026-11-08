package client

import (
	"fmt"
	"log/slog"

	"telephone.computer/shared/logging"
)

// Every way code the core runs could log an error's text through Attr.Err: any selection of Attrs's Err, however the
// package, the type or the value is named, through a type that embeds Attrs too; any conversion of a type whose
// methods include it to an interface or a type parameter, whose method set an assertion could give Err back from; and
// any type argument whose methods include it.
type (
	embedded struct{ logging.Attrs }
	pointed  struct{ *logging.Attrs }
	shadowed struct{ logging.Attrs }
	errer    interface{ Err(error) slog.Attr }
	aliased  = logging.Attrs
)

// Err is shadowed's own, which hides the one it embeds.
func (shadowed) Err(error) slog.Attr { return slog.Attr{} }

func generic[T any](T) {}

// asserted gives Err back from its type argument through an assertion, though no value of it is converted.
func asserted[T any](err error) slog.Attr {
	var t T
	return any(t).(errer).Err(err)
}

func Errors(logger *slog.Logger, err error) {
	logger.Error("failed", logging.Attr.ErrClass(err))
	logger.Error("failed", logging.Attr.Err(err))           // want `selects logging.Attrs.Err`
	logger.Error("failed", embedded{}.Err(err))             // want `selects logging.Attrs.Err`
	logger.Error("failed", pointed{&logging.Attr}.Err(err)) // want `selects logging.Attrs.Err`
	logger.Error("failed", embedded{}.Attrs.Err(err))       // want `selects logging.Attrs.Err`
	errOf := logging.Attrs.Err                              // want `selects logging.Attrs.Err`
	byValue := logging.Attrs{}.Err                          // want `selects logging.Attrs.Err`
	byPointer := (*logging.Attrs).Err                       // want `selects logging.Attrs.Err`
	logger.Error("failed", aliased{}.Err(err))              // want `selects logging.Attrs.Err`
	_, _, _ = errOf, byValue, byPointer
	logger.Error("failed", shadowed{}.Err(err))

	var face errer = logging.Attr    // want `converts logging.Attrs, whose methods include logging.Attrs.Err, to client.errer`
	var anything any = embedded{}    // want `converts client.embedded, whose methods include logging.Attrs.Err, to any`
	_ = errer(&logging.Attr)         // want `converts \*logging.Attrs, whose methods include logging.Attrs.Err, to client.errer`
	_ = fmt.Sprint(pointed{})        // want `converts client.pointed, whose methods include logging.Attrs.Err, to any`
	generic(logging.Attr)            // want `converts logging.Attrs, whose methods include logging.Attrs.Err, to T` `instantiates generic with logging.Attrs`
	_ = asserted[logging.Attrs](err) // want `instantiates asserted with logging.Attrs, whose methods include logging.Attrs.Err`
	_ = asserted[shadowed](err)
	var mine errer = shadowed{}
	seen := map[any]bool{}
	seen[logging.Attr] = true // want `converts logging.Attrs, whose methods include logging.Attrs.Err, to any`
	attrs := logging.Attr
	logger.Error("failed", attrs.Err(err)) // want `selects logging.Attrs.Err`
	_, _, _ = face, anything, mine
}
