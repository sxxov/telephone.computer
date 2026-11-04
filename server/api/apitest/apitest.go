// Package apitest serves the server's API in tests as the server serves it: a mux from api.NewMux under the server
// api.NewServer configures, on an httptest server. server/api's own tests use it, and those of what a call's log line
// reaches, such as server/sentry's.
package apitest

import (
	"context"
	"log/slog"
	"net/http"
	"net/http/httptest"

	"connectrpc.com/connect"

	"telephone.computer/server/api"
	"telephone.computer/server/api/gen/api/v1/apiv1server"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
)

// Open admits every call, as session.Gate admits SignIn: the gate of a test whose subject is not who may call.
func Open(ctx context.Context, _ connect.Spec, _ connect.Peer, _ http.Header) (context.Context, error) {
	return ctx, nil
}

// State serves api.v1.StateService through its generated handler: GetState calls the function.
type State func(context.Context) (*apiv1.GetStateResponse, error)

// GetState calls s.
func (s State) GetState(ctx context.Context, _ apiv1server.GetStateRequest) (*apiv1.GetStateResponse, error) {
	return s(ctx)
}

// Serve starts the server api.NewServer configures over mux, logging to logger. The test closes it before reading the
// log it wrote.
func Serve(mux *api.Mux, logger *slog.Logger) *httptest.Server {
	ts := httptest.NewUnstartedServer(nil)
	ts.Config = api.NewServer(mux, logger)
	ts.Start()
	return ts
}

// ServeState starts Serve's server over a mux that admits every call (Open) and serves getState as StateService, both
// logging to logger, and returns a client for it, made with options.
func ServeState(logger *slog.Logger, getState State, options ...connect.ClientOption) (*httptest.Server,
	apiv1connect.StateServiceClient,
) {
	mux := api.NewMux(logger, Open)
	api.Mount(mux, apiv1server.NewStateServiceHandler, apiv1server.StateServer(getState))
	ts := Serve(mux, logger)
	return ts, apiv1connect.NewStateServiceClient(ts.Client(), ts.URL, options...)
}
