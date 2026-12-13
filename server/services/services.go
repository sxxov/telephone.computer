// Package services serves the server's Connect API: every service, behind the session gate, as the server mounts
// them. The binary and the tests that call a service through the gate build the same mux, so a test never serves a
// service as no server does.
package services

import (
	"context"
	"log/slog"
	"net/http"

	"telephone.computer/server/api"
	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/billing"
	"telephone.computer/server/chats"
	"telephone.computer/server/config"
	"telephone.computer/server/identity"
	"telephone.computer/server/identity/oidc"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/push"
	"telephone.computer/server/spaces"
	"telephone.computer/server/state"
	"telephone.computer/shared/database"
)

// BuildMux returns a mux serving every Connect service over control, ChatService and MemoryService through windows,
// and the stores' webhooks through bills. landed waits for the bucket to hold control.db's writes so far, before a
// call that removes access answers. The other plain routes, such as /healthz, are the caller's to add.
func BuildMux(control *database.File, tokens *oidc.Checker, bills *billing.Service, windows *chats.Service,
	landed func(context.Context) error, cfg config.Config, gateways push.Gateways, logger *slog.Logger,
) *api.Mux {
	mux := api.NewMux(logger, session.Gate(control))
	ids := identity.New(control, tokens, landed, cfg.PublicURL, gateways, logger)
	api.Mount(mux, apiv1server.NewAuthServiceHandler, apiv1server.AuthServer(ids))
	api.Mount(mux, apiv1server.NewDeviceServiceHandler, apiv1server.DeviceServer(ids))
	api.Mount(mux, apiv1server.NewStateServiceHandler, apiv1server.StateServer(state.New(control)))
	api.Mount(mux, apiv1server.NewSpaceServiceHandler,
		apiv1server.SpaceServer(spaces.New(control, landed, cfg.PaymentBypass, logger)))
	api.Mount(mux, apiv1server.NewBillingServiceHandler, apiv1server.BillingServer(bills))
	api.Mount(mux, apiv1server.NewChatServiceHandler, apiv1server.ChatServer(windows))
	api.Mount(mux, apiv1server.NewMemoryServiceHandler, apiv1server.MemoryServer(chats.NewMemories(windows)))
	api.Mount(mux, apiv1server.NewSuggestionServiceHandler, apiv1server.SuggestionServer(unserved{}))
	mux.RouteWithBody(billing.AppleWebhookRoute, billing.WebhookBytesMax, http.HandlerFunc(bills.ServeAppleWebhook))
	mux.RouteWithBody(billing.GoogleWebhookRoute, billing.WebhookBytesMax, http.HandlerFunc(bills.ServeGoogleWebhook))
	return mux
}

// unserved refuses every SuggestionService call the gate admits as Unimplemented, until a handler serves them.
type unserved struct{}

func (unserved) Get(context.Context, apiv1server.SuggestionServiceGetRequest) (apiv1server.SuggestionServiceGetResponse,
	error,
) {
	return apiv1server.SuggestionServiceGetResponse{}, api.RefuseUnserved()
}

func (unserved) Generate(context.Context, apiv1server.GenerateRequest) (apiv1server.GenerateResponse, error) {
	return apiv1server.GenerateResponse{}, api.RefuseUnserved()
}

func (unserved) Ask(context.Context, apiv1server.AskRequest) (apiv1server.AskResponse, error) {
	return apiv1server.AskResponse{}, api.RefuseUnserved()
}
