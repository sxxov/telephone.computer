// Package services serves the server's Connect API: every service, behind the session gate, as the server mounts
// them. The binary and the tests that call a service through the gate build the same mux, so a test never serves a
// service as no server does.
package services

import (
	"context"
	"errors"
	"log/slog"
	"net/http"

	"connectrpc.com/connect"

	"telephone.computer/server/api"
	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/billing"
	"telephone.computer/server/config"
	"telephone.computer/server/identity"
	"telephone.computer/server/identity/oidc"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/push"
	"telephone.computer/server/spaces"
	"telephone.computer/server/state"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// BuildMux returns a mux serving every Connect service over control, admitting each call through session.Gate and
// logging to logger: AuthService and DeviceService, checking ID tokens with tokens, giving push endpoints under cfg's
// PublicURL and sending push tokens their challenges through gateways (identity.New); StateService; SpaceService, under
// cfg's PaymentBypass (spaces.New); BillingService through bills, which serves the stores' webhooks too; and
// ChatService and MemoryService, not served yet (unserved), until the server wires server/chats' Service. landed waits
// for the bucket to hold control.db's writes so far, before a call that removes access answers. Each service mounts
// through its generated server package (api.Mount). The other plain routes, such as /healthz, are the caller's to add.
func BuildMux(control *database.File, tokens *oidc.Checker, bills *billing.Service, landed func(context.Context) error,
	cfg config.Config, gateways push.Gateways, logger *slog.Logger,
) *api.Mux {
	mux := api.NewMux(logger, session.Gate(control))
	ids := identity.New(control, tokens, landed, cfg.PublicURL, gateways, logger)
	api.Mount(mux, apiv1server.NewAuthServiceHandler, apiv1server.AuthServer(ids))
	api.Mount(mux, apiv1server.NewDeviceServiceHandler, apiv1server.DeviceServer(ids))
	api.Mount(mux, apiv1server.NewStateServiceHandler, apiv1server.StateServer(state.New(control)))
	api.Mount(mux, apiv1server.NewSpaceServiceHandler,
		apiv1server.SpaceServer(spaces.New(control, landed, cfg.PaymentBypass)))
	api.Mount(mux, apiv1server.NewBillingServiceHandler, apiv1server.BillingServer(bills))
	api.Mount(mux, apiv1server.NewChatServiceHandler, apiv1server.ChatServer(unserved{}))
	api.Mount(mux, apiv1server.NewMemoryServiceHandler, apiv1server.MemoryServer(unserved{}))
	mux.Route(billing.AppleWebhookRoute, billing.WebhookBytesMax, http.HandlerFunc(bills.ServeAppleWebhook))
	mux.Route(billing.GoogleWebhookRoute, billing.WebhookBytesMax, http.HandlerFunc(bills.ServeGoogleWebhook))
	return mux
}

// unserved is ChatService and MemoryService until the memory pipeline serves them: it refuses each call the gate
// admits as Unimplemented. The core keeps a window refused so and uploads it again later, and registers its chats
// again.
type unserved struct{}

func (unserved) UploadWindow(context.Context, apiv1server.UploadWindowRequest) (*apiv1.UploadWindowResponse, error) {
	return nil, refuseUnserved()
}

func (unserved) RegisterChats(context.Context, apiv1server.RegisterChatsRequest) (*apiv1.RegisterChatsResponse,
	error,
) {
	return nil, refuseUnserved()
}

func (unserved) DeleteSource(context.Context, apiv1server.DeleteSourceRequest) (*apiv1.DeleteSourceResponse, error) {
	return nil, refuseUnserved()
}

func (unserved) Remember(context.Context, apiv1server.RememberRequest) (*apiv1.RememberResponse, error) {
	return nil, refuseUnserved()
}

func (unserved) ClearMemories(context.Context, apiv1server.ClearMemoriesRequest) (*apiv1.ClearMemoriesResponse,
	error,
) {
	return nil, refuseUnserved()
}

func (unserved) List(context.Context, apiv1server.MemoryServiceListRequest) (*apiv1.MemoryServiceListResponse, error) {
	return nil, refuseUnserved()
}

func (unserved) BySources(context.Context, apiv1server.BySourcesRequest) (*apiv1.BySourcesResponse, error) {
	return nil, refuseUnserved()
}

func (unserved) Delete(context.Context, apiv1server.MemoryServiceDeleteRequest) (*apiv1.MemoryServiceDeleteResponse,
	error,
) {
	return nil, refuseUnserved()
}

// refuseUnserved returns unserved's refusal of a call: one of its own, since a *connect.Error carries metadata.
func refuseUnserved() error {
	return connect.NewError(connect.CodeUnimplemented, errors.ErrUnsupported)
}
