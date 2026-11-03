package api

import (
	"log/slog"

	"connectrpc.com/connect"
	"connectrpc.com/validate"
)

// RequestBytesMax is the largest request body Connect reads.
var RequestBytesMax = requestBytesMax

// Admit runs next behind the interceptors NewMux puts before every handler: the call log, then protovalidate. The
// recovery between them needs a handler, so it is left out.
func Admit(logger *slog.Logger, next connect.UnaryFunc) connect.UnaryFunc {
	return callLog(logger)(validate.NewInterceptor().WrapUnary(next))
}
