// Package endpoint serves the server's API in tests as the server serves it: a mux from api.NewMux under the server
// api.NewServer configures, on an httptest server, on loopback (Serve) or in memory (ServeInMemory). server/api's own
// tests use it, and those of what a call's log line
// reaches, such as server/sentry's. Admitted gives a handler's test the context a call runs in once the session gate
// has admitted it, without serving it.
package endpoint

import (
	"context"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"connectrpc.com/connect"

	"telephone.computer/server/api"
	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/identity/session"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
)

// Open admits every call, as session.Gate admits SignIn: the gate of a test whose subject is not who may call.
func Open(ctx context.Context, _ connect.Spec, _ connect.Peer, _ http.Header) (context.Context, error) {
	return ctx, nil
}

// Admit runs a call to procedure carrying token, as Authorization: Bearer <token>, through session.Gate over
// control, as the server does before the call's handler, and returns the context the handler runs it in, or the gate's
// refusal. An empty token sends no Authorization header.
func Admit(ctx context.Context, control *database.File, procedure, token string) (context.Context, error) {
	header := http.Header{}
	if token != "" {
		header.Set("Authorization", "Bearer "+token)
	}
	return session.Gate(control)(ctx, connect.Spec{Procedure: procedure}, connect.Peer{}, header)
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

// ServeInMemory makes Serve's server over mux on httptest's in-memory network, logging to logger, for a test in a
// synctest bubble: its connections and timeouts then run on the bubble's clock. Its Client reaches it whatever host a
// request names, and it closes at the test's end.
func ServeInMemory(t testing.TB, mux *api.Mux, logger *slog.Logger) *httptest.Server {
	ts := httptest.NewTestServer(t, nil)
	ts.Config = api.NewServer(mux, logger)
	return ts
}

// BuildStateMux is a mux that admits every call (Open) and serves fetchState as StateService, logging to logger.
func BuildStateMux(logger *slog.Logger, getState State) *api.Mux {
	mux := api.NewMux(logger, Open)
	api.Mount(mux, apiv1server.NewStateServiceHandler, apiv1server.StateServer(getState))
	return mux
}

// ServeState starts Serve's server over StateMux, both logging to logger, and returns a client for it, made with
// options.
func ServeState(logger *slog.Logger, getState State, options ...connect.ClientOption) (*httptest.Server,
	apiv1connect.StateServiceClient,
) {
	ts := Serve(BuildStateMux(logger, getState), logger)
	return ts, apiv1connect.NewStateServiceClient(ts.Client(), ts.URL, options...)
}
