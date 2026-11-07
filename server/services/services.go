// Package services serves the server's Connect API: every service, behind the session gate, as the server mounts
// them. The binary and the tests that call a service through the gate build the same mux, so a test never serves a
// service as no server does.
package services

import (
	"context"
	"log/slog"

	"telephone.computer/server/api"
	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/config"
	"telephone.computer/server/identity"
	"telephone.computer/server/identity/idtoken"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/spaces"
	"telephone.computer/server/state"
	"telephone.computer/shared/sqltx"
)

// Mux returns a mux serving every Connect service over control, admitting each call through session.Gate and logging
// to logger: AuthService and DeviceService, checking ID tokens with tokens and giving push endpoints under cfg's
// PublicURL (identity.New); StateService; and SpaceService, under cfg's PaymentBypass (spaces.New). landed waits for
// the bucket to hold control.db's writes so far, before a call that removes access answers. Each service mounts
// through its generated server package (api.Mount). The plain routes, such as /healthz, are the caller's to add.
func Mux(control *sqltx.File, tokens *idtoken.Checker, landed func(context.Context) error, cfg config.Config,
	logger *slog.Logger,
) *api.Mux {
	mux := api.NewMux(logger, session.Gate(control))
	ids := identity.New(control, tokens, landed, cfg.PublicURL, logger)
	api.Mount(mux, apiv1server.NewAuthServiceHandler, apiv1server.AuthServer(ids))
	api.Mount(mux, apiv1server.NewDeviceServiceHandler, apiv1server.DeviceServer(ids))
	api.Mount(mux, apiv1server.NewStateServiceHandler, apiv1server.StateServer(state.New(control)))
	api.Mount(mux, apiv1server.NewSpaceServiceHandler,
		apiv1server.SpaceServer(spaces.New(control, landed, cfg.PaymentBypass)))
	return mux
}
