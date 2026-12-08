package signin_test

import (
	"context"
	"errors"
	"io"
	"net"
	"strings"
	"testing"

	"connectrpc.com/connect"

	"telephone.computer/server/api"
	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/harness/host"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/refusal"
)

// The dev client's path through the composed server: a dev token signs in on a staging server, its session lists
// the device and signs it out, and then the session is refused before its body is read, as is a made-up session that
// is the sentinel. Neither the answers nor the log hold the dev key, the token, the account or that session.
func TestADevSignInIsServedThroughTheGate(t *testing.T) {
	t.Parallel()
	log := sink.New(t)
	url, stop, err := host.Boot(host.BuildEnvironment(t.TempDir(), t.TempDir(), map[string]string{"DEV_SIGN_IN_KEY": sink.Sentinel}), log)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := stop(); err != nil {
			t.Errorf("the server stopped with %v, want a clean drain", err)
		}
	})
	req, err := host.SignInDev("agent-" + sink.Sentinel)
	if err != nil {
		t.Fatal(err)
	}
	signedIn, err := apiv1connect.NewAuthServiceClient(host.NewClient(""), url).SignIn(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}
	session := host.NewClient(signedIn.GetSessionToken())
	auth, devices := apiv1connect.NewAuthServiceClient(session, url), apiv1connect.NewDeviceServiceClient(session, url)
	listed, err := devices.List(t.Context(), &apiv1.DeviceServiceListRequest{})
	if err != nil || len(listed.GetDevices()) != 1 || !listed.GetDevices()[0].GetCurrent() {
		t.Fatalf("List = %v, %v; want the device signing in", listed, err)
	}
	if _, err := auth.SignOut(t.Context(), &apiv1.SignOutRequest{}); err != nil {
		t.Fatal(err)
	}
	_, err = devices.List(t.Context(), &apiv1.DeviceServiceListRequest{})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("List after SignOut = %v, want Unauthenticated", err)
	}
	if form, holds := sink.FindSentinel(err.Error()); holds {
		t.Errorf("the refusal quotes the session, %s: %v", form, err)
	}
	made := host.NewClient(strings.Repeat(sink.Sentinel, 2)[:len(signedIn.GetSessionToken())])
	_, err = apiv1connect.NewDeviceServiceClient(made, url).List(t.Context(), &apiv1.DeviceServiceListRequest{})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("List with a made-up session = %v, want Unauthenticated", err)
	}
	if form, holds := sink.FindSentinel(err.Error()); holds {
		t.Errorf("the refusal quotes the made-up session, %s: %v", form, err)
	}
	sink.Clean(t, log, `"msg":"call","procedure":"`+apiv1connect.AuthServiceSignOutProcedure+`"`,
		`"msg":"call refused","procedure":"`+apiv1connect.DeviceServiceListProcedure+`"`)
}

// A provider token that fails on SignIn or DeleteAccount must leave a live session in place. Signing the same person
// in twice lets one device revoke the other so the client can distinguish a lost session by its SignedOut detail.
func TestOnlyALostSessionAnswersSignedOut(t *testing.T) {
	t.Parallel()
	url, stop, err := host.Boot(host.BuildEnvironment(t.TempDir(), t.TempDir(), map[string]string{
		"DEV_SIGN_IN_KEY": host.DevKey,
	}), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := stop(); err != nil {
			t.Errorf("the server stopped with %v, want a clean drain", err)
		}
	})
	auth := apiv1connect.NewAuthServiceClient(host.NewClient(""), url)
	signIn := func() string {
		req, err := host.SignInDev("agent")
		if err != nil {
			t.Fatal(err)
		}
		res, err := auth.SignIn(t.Context(), req)
		if err != nil {
			t.Fatal(err)
		}
		return res.GetSessionToken()
	}
	revoked := apiv1connect.NewDeviceServiceClient(host.NewClient(signIn()), url)
	listed, err := revoked.List(t.Context(), &apiv1.DeviceServiceListRequest{})
	if err != nil || len(listed.GetDevices()) != 1 || !listed.GetDevices()[0].GetCurrent() {
		t.Fatalf("List = %v, %v, want the device signing in", listed, err)
	}
	live := host.NewClient(signIn())
	devices := apiv1connect.NewDeviceServiceClient(live, url)
	if _, err := devices.Revoke(t.Context(), &apiv1.DeviceServiceRevokeRequest{DeviceId: listed.GetDevices()[0].GetId()}); err != nil {
		t.Fatal(err)
	}
	bad, err := host.SignInDev("agent")
	if err != nil {
		t.Fatal(err)
	}
	bad.IdToken = sink.Sentinel
	for _, test := range []struct {
		name        string
		call        func(context.Context) error
		wantDetails int
	}{
		{"a revoked session", func(ctx context.Context) error {
			_, err := revoked.List(ctx, &apiv1.DeviceServiceListRequest{})
			return err
		}, 1},
		{"a failed SignIn token", func(ctx context.Context) error {
			_, err := auth.SignIn(ctx, bad)
			return err
		}, 0},
		{"a failed DeleteAccount token", func(ctx context.Context) error {
			_, err := apiv1connect.NewAuthServiceClient(live, url).DeleteAccount(ctx, &apiv1.DeleteAccountRequest{
				Provider: bad.GetProvider(), IdToken: bad.GetIdToken(), Nonce: bad.GetNonce(),
			})
			return err
		}, 0},
	} {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()
			var refused *connect.Error
			if err := test.call(t.Context()); !errors.As(err, &refused) || refused.Code() != connect.CodeUnauthenticated {
				t.Fatalf("call = %v, want Unauthenticated", err)
			}
			if count := len(refused.Details()); count != test.wantDetails {
				t.Fatalf("refusal has %d details, want %d", count, test.wantDetails)
			}
			if test.wantDetails == 1 && !refusal.FindSignedOut(refused) {
				t.Error("the refusal's detail did not decode as SignedOut")
			}
		})
	}
}

// A device must know whose data it may show before it uses the session SignIn starts, so SignIn names the person as
// GetState does: one provider subject signing in again is the same id, another subject is another, and a refused
// sign-in names no one.
func TestASignInAnswersWhoSignedIn(t *testing.T) {
	t.Parallel()
	url, stop, err := host.Boot(host.BuildEnvironment(t.TempDir(), t.TempDir(), map[string]string{
		"DEV_SIGN_IN_KEY": host.DevKey,
	}), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := stop(); err != nil {
			t.Errorf("the server stopped with %v, want a clean drain", err)
		}
	})
	auth := apiv1connect.NewAuthServiceClient(host.NewClient(""), url)
	signIn := func(req *apiv1.SignInRequest) string {
		res, err := auth.SignIn(t.Context(), req)
		if err != nil {
			t.Fatal(err)
		}
		state, err := apiv1connect.NewStateServiceClient(host.NewClient(res.GetSessionToken()), url).
			GetState(t.Context(), &apiv1.GetStateRequest{})
		if err != nil {
			t.Fatal(err)
		}
		if res.GetUserId() == "" || res.GetUserId() != state.GetUserId() {
			t.Fatalf("SignIn answered user %q, and its session's GetState %q; want the same id", res.GetUserId(),
				state.GetUserId())
		}
		return res.GetUserId()
	}
	firstReq, err := host.SignInDev("agent-1")
	if err != nil {
		t.Fatal(err)
	}
	laterReq, err := host.SignInDev("agent-1")
	if err != nil {
		t.Fatal(err)
	}
	otherReq, err := host.SignInDev("agent-2")
	if err != nil {
		t.Fatal(err)
	}
	first, later, other := signIn(firstReq), signIn(laterReq), signIn(otherReq)
	if later != first {
		t.Errorf("a later sign-in by the same subject answered user %q, want the first's %q", later, first)
	}
	if other == first {
		t.Errorf("a sign-in by another subject answered the first subject's user %q", other)
	}
	bad, err := host.SignInDev("agent-1")
	if err != nil {
		t.Fatal(err)
	}
	bad.IdToken = "not a token"
	for _, test := range []struct {
		name string
		req  *apiv1.SignInRequest
	}{
		{"a token that does not pass", bad},
		{"a token whose nonce signed in already", firstReq},
	} {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()
			// A client of its own: one shared by parallel calls may dial a connection it never uses, which the server's
			// drain waits on past its timeout.
			res, err := apiv1connect.NewAuthServiceClient(host.NewClient(""), url).SignIn(t.Context(), test.req)
			if connect.CodeOf(err) != connect.CodeUnauthenticated || res.GetUserId() != "" {
				t.Errorf("SignIn = user %q, %v; want no user and Unauthenticated", res.GetUserId(), err)
			}
		})
	}
}

// The dev client's first Space through the composed server: on staging, whose payment bypass server/fly.toml turns
// on, the Space is paid for at once, GetState over GET shows it under a new ETag, and the same ETag then
// answers 304.
func TestTheBypassPaysForTheDevClientsSpaceOnStaging(t *testing.T) {
	t.Parallel()
	url, stop, err := host.Boot(host.BuildEnvironment(t.TempDir(), t.TempDir(), map[string]string{
		"DEV_SIGN_IN_KEY": sink.Sentinel, "PAYMENT_BYPASS": "true",
	}), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := stop(); err != nil {
			t.Errorf("the server stopped with %v, want a clean drain", err)
		}
	})
	req, err := host.SignInDev("agent-1")
	if err != nil {
		t.Fatal(err)
	}
	signedIn, err := apiv1connect.NewAuthServiceClient(host.NewClient(""), url).SignIn(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}
	session := host.NewClient(signedIn.GetSessionToken())
	states := apiv1connect.NewStateServiceClient(session, url, connect.WithHTTPGet())
	const id = "00000000-0000-4000-8000-0000000000a1"
	if _, err := apiv1connect.NewSpaceServiceClient(session, url).Create(t.Context(), &apiv1.SpaceServiceCreateRequest{
		SpaceId: id, Name: "Agents", Plan: apiv1.Plan_PLAN_TEAM, SelectAll: true,
	}); err != nil {
		t.Fatal(err)
	}
	ctx, call := connect.NewClientContext(t.Context())
	got, err := states.GetState(ctx, &apiv1.GetStateRequest{})
	if err != nil || len(got.GetSpaces()) != 1 || got.GetSpaces()[0].GetId() != id ||
		got.GetSpaces()[0].GetEntitlement() == nil || !got.GetSpaces()[0].GetSelectAll() {
		t.Fatalf("GetState = %v, %v; want the Space, paid for, with Select All on", got, err)
	}
	ctx, again := connect.NewClientContext(t.Context())
	again.RequestHeader().Set("If-None-Match", call.ResponseHeader().Get("Etag"))
	if _, err := states.GetState(ctx, &apiv1.GetStateRequest{}); !connect.IsNotModifiedError(err) {
		t.Errorf("GetState with the ETag it answered = %v; want Not Modified", err)
	}
}

// SignIn is the one call admitted without a session, so it reads no more of a body than its schema allows
// (apiv1server.ReadBytesMax): a SignIn whose ID token alone is that long, which the limit every service shares would
// read whole, is refused with ResourceExhausted.
func TestASignInOverItsSchemasLimitIsRefused(t *testing.T) {
	t.Parallel()
	dev := map[string]string{"DEV_SIGN_IN_KEY": sink.Sentinel}
	url, stop, err := host.Boot(host.BuildEnvironment(t.TempDir(), t.TempDir(), dev), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := stop(); err != nil {
			t.Errorf("the server stopped with %v, want a clean drain", err)
		}
	})
	req, err := host.SignInDev("agent-1")
	if err != nil {
		t.Fatal(err)
	}
	limit, ok := apiv1server.ReadBytesMax(apiv1connect.AuthServiceSignInProcedure)
	if !ok || limit >= api.RequestBytesMax {
		t.Fatalf("SignIn reads %d bytes, bounded %t; want fewer than the %d every service shares", limit, ok,
			api.RequestBytesMax)
	}
	req.IdToken = strings.Repeat("a", limit)
	_, err = apiv1connect.NewAuthServiceClient(host.NewClient(""), url).SignIn(t.Context(), req)
	if connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("a SignIn of over %d bytes without a session = %v, want ResourceExhausted", limit, err)
	}
}

// A production server offers no dev provider: it refuses to boot with a dev key, and without one it says at boot what
// it offers, and refuses a dev token as a provider it does not offer.
func TestProductionHasNoDevProvider(t *testing.T) {
	t.Parallel()
	production := map[string]string{"ENVIRONMENT": "production", "GOOGLE_CLIENT_IDS": "client-1.apps.googleusercontent.com"}
	keyed := host.BuildEnvironment(t.TempDir(), t.TempDir(), production)
	keyed["DEV_SIGN_IN_KEY"] = sink.Sentinel
	// Should the refusal regress, the server serves: the test fails then, and the server drains at once.
	ctx, cancel := context.WithCancel(t.Context())
	err := host.Serve(ctx, keyed, logging.New(io.Discard), func(net.Addr) {
		t.Error("a production server with a dev key is serving")
		cancel()
	})
	cancel()
	if err == nil || !strings.Contains(err.Error(), "DEV_SIGN_IN_KEY is set, which production refuses") {
		t.Fatalf("a production boot with a dev key = %v, want it refused", err)
	}
	if form, holds := sink.FindSentinel(err.Error()); holds {
		t.Errorf("the refusal quotes the key, %s: %v", form, err)
	}
	log := sink.New(t)
	url, stop, err := host.Boot(host.BuildEnvironment(t.TempDir(), t.TempDir(), production), log)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := stop(); err != nil {
			t.Errorf("the server stopped with %v, want a clean drain", err)
		}
	})
	req, err := host.SignInDev("agent-1")
	if err != nil {
		t.Fatal(err)
	}
	_, err = apiv1connect.NewAuthServiceClient(host.NewClient(""), url).SignIn(t.Context(), req)
	if connect.CodeOf(err) != connect.CodeUnauthenticated || !strings.Contains(err.Error(), "does not offer that provider") {
		t.Fatalf("a dev sign-in on production = %v, want Unauthenticated: the provider is not offered", err)
	}
	sink.Clean(t, log, `"msg":"identity","offered":["`+apiv1.Provider_PROVIDER_GOOGLE.String()+`"]}`)
}
