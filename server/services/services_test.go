package services_test

import (
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"telephone.computer/server/billing"
	"telephone.computer/server/config"
	"telephone.computer/server/harness/bucket"
	"telephone.computer/server/harness/endpoint"
	"telephone.computer/server/identity/oidc"
	"telephone.computer/server/push"
	"telephone.computer/server/services"
	"telephone.computer/server/store"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/procedure"
)

// control is control.db as the server opens it.
var control = templates.New(store.OpenControl)

// Every method of every api.v1 service is served, behind the session gate: a call without a session finds its route,
// and one the gate does not admit without a session, as it admits SignIn, is refused Unauthenticated before its
// handler. No call reaches ChatService's or SuggestionService's handler, so neither has a service behind it.
func TestEveryServiceOfTheAPIIsMountedBehindTheGate(t *testing.T) {
	t.Parallel()
	logger := logging.New(io.Discard)
	f := control.Open(t)
	mux := services.BuildMux(f, oidc.New(config.Identity{}, time.Time{}, nil, logger),
		billing.New(config.StoreBilling{}, f, nil, nil, nil, logger), nil, nil, (&bucket.Landing{}).Wait,
		config.Config{PublicURL: "https://server.test"}, push.Gateways{}, logger)
	ts := endpoint.Serve(mux, logger)
	t.Cleanup(ts.Close)
	all := procedure.ListAll()
	if len(all) == 0 {
		t.Fatal("api.v1 has no service, so the test checks nothing")
	}
	for _, p := range all {
		name := p.Name
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			_, refused := endpoint.Admit(t.Context(), f, name, "")
			res, err := ts.Client().Post(ts.URL+name, "application/json", strings.NewReader("{}"))
			if err != nil {
				t.Fatal(err)
			}
			body, err := io.ReadAll(res.Body)
			if err := errors.Join(err, res.Body.Close()); err != nil {
				t.Fatal(err)
			}
			switch {
			case res.StatusCode == http.StatusNotFound:
				t.Errorf("%s answers %s: mount its service in services.BuildMux", name, res.Status)
			case refused != nil && (res.StatusCode != http.StatusUnauthorized ||
				!strings.Contains(string(body), `"code":"unauthenticated"`)):
				t.Errorf("%s without a session answers %s, %s; want Unauthenticated from the gate: mount its service "+
					"through api.Mount", name, res.Status, body)
			}
		})
	}
}

// Both store webhooks are served as plain routes with a body (api.Mux.RouteWithBody), each logged by its route
// pattern: with the stores off, each answers 503, so the store sends it again later.
func TestTheStoreWebhooksAreServedAsRoutes(t *testing.T) {
	t.Parallel()
	log := sink.New(t)
	logger := logging.New(log)
	f := control.Open(t)
	mux := services.BuildMux(f, oidc.New(config.Identity{}, time.Time{}, nil, logger),
		billing.New(config.StoreBilling{}, f, nil, nil, nil, logger), nil, nil, (&bucket.Landing{}).Wait,
		config.Config{PublicURL: "https://server.test"}, push.Gateways{}, logger)
	ts := endpoint.ServeInMemory(t, mux, logger)
	for _, path := range []string{billing.AppleWebhookPath, billing.GoogleWebhookPath} {
		res, err := ts.Client().Post(ts.URL+path, "application/json", strings.NewReader("{}"))
		if err != nil {
			t.Fatal(err)
		}
		if err := res.Body.Close(); err != nil || res.StatusCode != http.StatusServiceUnavailable {
			t.Errorf("POST %s answers %s, %v; want 503 with the stores off", path, res.Status, err)
		}
	}
	sink.Clean(t, log, `"msg":"route","route":"POST /webhooks/apple","status":503`,
		`"msg":"route","route":"POST /webhooks/google","status":503`)
}
