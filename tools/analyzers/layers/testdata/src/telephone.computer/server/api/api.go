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

func Mux(srv apiv1server.StateServer, svc apiv1connect.StateServiceHandler) *http.ServeMux {
	mux := http.NewServeMux()
	mux.Handle(apiv1server.NewStateServiceHandler(srv))
	mux.Handle(apiv1server.NewStateServiceHandler(srv, connect.WithCodec(latin1{}))) // want `connect.WithCodec is for the generated …server packages alone`
	mux.Handle(apiv1connect.NewStateServiceHandler(svc))                             // want `apiv1connect.NewStateServiceHandler is for the generated …server packages alone: mount a Connect service through its generated …server package`
	mount := apiv1connect.NewStateServiceHandler                                     // want `apiv1connect.NewStateServiceHandler is for the generated …server packages alone`
	mux.Handle(mount(svc))
	mux.Handle("/x", connect.NewUnaryHandlerSimple("/x", func(context.Context, *v1.GetStateRequest) (*v1.GetStateResponse, error) { // want `connect.NewUnaryHandlerSimple is for the generated …connect packages alone`
		return nil, nil
	}))
	_ = connect.NewErrorWriter()
	return mux
}
