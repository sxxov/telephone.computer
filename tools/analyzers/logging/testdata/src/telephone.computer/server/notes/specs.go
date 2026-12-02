package notes

import (
	"log/slog"
	"net/http"

	"connectrpc.com/connect"

	"telephone.computer/shared/logging"
)

// mirror is a struct whose fields are a Spec's, so it converts to one.
type mirror struct {
	StreamType       connect.StreamType
	Schema           any
	Procedure        string
	IsClient         bool
	IdempotencyLevel connect.IdempotencyLevel
}

type wrapped struct{ connect.Spec }

// Specs logs a call's procedure from the Spec Connect gave it, and from Specs the code made.
func Specs(logger *slog.Logger, req connect.AnyRequest, r *http.Request, m mirror) {
	spec := req.Spec()
	logger.Info("call", logging.Attr.LogProcedure(spec))
	logger.Info("call", logging.Attr.LogProcedure(connect.Spec{Procedure: r.URL.Path})) // want `builds a connect.Spec`
	logger.Info("call", logging.Attr.LogProcedure(connect.Spec(m)))                     // want `builds a connect.Spec`
	spec.Procedure = r.URL.Path                                                         // want `builds a connect.Spec`
	spec.IdempotencyLevel++                                                             // want `builds a connect.Spec`
	path := &spec.Procedure                                                             // want `builds a connect.Spec`
	*path = r.URL.RawQuery
	w := wrapped{Spec: spec}
	w.Procedure = r.URL.Path    // want `builds a connect.Spec`
	specs := []connect.Spec{{}} // want `builds a connect.Spec`
	var zero connect.Spec
	logger.Info("call", logging.Attr.LogProcedure(zero), logging.Attr.LogProcedure(w.Spec), logging.Attr.LogProcedure(specs[0]))
}
