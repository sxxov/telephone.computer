// Package services mounts every service, as the server's does.
package services

import (
	"net/http"

	"telephone.computer/server/api"
	"telephone.computer/server/api/gen/api/v1/apiv1server"
)

func BuildMux(m *api.Mux, plain *http.ServeMux, srv apiv1server.StateServer) {
	api.Mount(m, apiv1server.NewStateServiceHandler, srv)
	plain.Handle(apiv1server.NewStateServiceHandler(srv)) // want `apiv1server.NewStateServiceHandler is for api.Mount alone`
}
