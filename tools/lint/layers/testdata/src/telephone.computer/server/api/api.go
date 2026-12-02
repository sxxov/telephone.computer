package api

import (
	"context"
	"net/http"

	"connectrpc.com/connect"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	v1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
)

type latin1 struct{}

func (latin1) Name() string                    { return "json; charset=latin1" }
func (latin1) Marshal(any) ([]byte, error)     { return nil, nil }
func (latin1) Unmarshal(b []byte, _ any) error { return nil }

// Mux stands in for the server's mux, whose options hold the session gate.
type Mux struct{ mux *http.ServeMux }

// Mount serves a service through its generated server package, with the options every service shares.
func Mount[S any](m *Mux, newHandler func(S, ...connect.HandlerOption) (string, http.Handler), srv S) {
	m.mux.Handle(newHandler(srv))
}

func Serve(srv apiv1server.StateServer, svc apiv1connect.StateServiceHandler) *http.ServeMux {
	mux := http.NewServeMux()
	Mount(&Mux{mux}, apiv1server.NewStateServiceHandler, srv)
	Mount(&Mux{mux}, (apiv1server.NewStateServiceHandler), srv)
	mux.Handle(apiv1server.NewStateServiceHandler(srv))                              // want `apiv1server.NewStateServiceHandler is for api.Mount alone: served any other way, a service is past the session gate`
	mux.Handle(apiv1server.NewStateServiceHandler(srv, connect.WithCodec(latin1{}))) // want `apiv1server.NewStateServiceHandler is for api.Mount alone` `connect.WithCodec is for the generated …server packages alone`
	mux.Handle(apiv1connect.NewStateServiceHandler(svc))                             // want `apiv1connect.NewStateServiceHandler is for the generated …server packages alone: mount a Connect service through its generated …server package`
	mount := apiv1connect.NewStateServiceHandler                                     // want `apiv1connect.NewStateServiceHandler is for the generated …server packages alone`
	mux.Handle(mount(svc))
	served := apiv1server.NewStateServiceHandler // want `apiv1server.NewStateServiceHandler is for api.Mount alone`
	Mount(&Mux{mux}, served, srv)
	mux.Handle("/x", connect.NewUnaryHandlerSimple("/x", func(context.Context, *v1.GetStateRequest) (*v1.GetStateResponse, error) { // want `connect.NewUnaryHandlerSimple is for the generated …connect packages alone`
		return nil, nil
	}))
	_ = connect.NewErrorWriter()
	return mux
}
