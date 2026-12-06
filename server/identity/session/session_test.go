package session_test

import (
	"context"
	"crypto/rand"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"

	"connectrpc.com/connect"

	"telephone.computer/server/api"
	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/harness/endpoint"
	"telephone.computer/server/harness/handler"
	"telephone.computer/server/harness/host"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/store"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/procedure"
)

// control is control.db as the server opens it.
var control = templates.New(store.OpenControl)

// The gate admits SignIn without a session, and every other call only with a live session as a bearer token, which
// the call then runs as. Any other header is refused with ErrSignIn before a handler, by its digest lookup alone, and
// the refusal quotes nothing the call carried.
func TestTheGateAdmitsOnlyALiveSession(t *testing.T) {
	t.Parallel()
	ctx, f := t.Context(), control.Open(t)
	live, device, err := handler.SignIn(ctx, f, "user-1", apiv1.Provider_PROVIDER_DEV)
	if err != nil {
		t.Fatal(err)
	}
	want := session.Caller{User: "user-1", Device: device}
	gate := session.Gate(f)
	call := func(ctx context.Context, procedure, authorization string) (context.Context, error) {
		header := http.Header{}
		if authorization != "" {
			header.Set("Authorization", authorization)
		}
		return gate(ctx, connect.Spec{Procedure: procedure}, connect.Peer{}, header)
	}
	if _, err := call(ctx, apiv1connect.AuthServiceSignInProcedure, ""); err != nil {
		t.Errorf("SignIn without a session = %v, want it admitted", err)
	}
	admitted, err := call(ctx, apiv1connect.DeviceServiceListProcedure, "Bearer "+live)
	if err != nil {
		t.Fatalf("a live session = %v, want it admitted", err)
	}
	if got := session.ReadCaller(admitted); got != want {
		t.Errorf("the call runs as %+v, want %+v", got, want)
	}
	made := strings.Repeat(sink.Sentinel, 2)[:len(live)]
	for name, authorization := range map[string]string{
		"no session": "", "a made-up session": "Bearer " + made, "a session too long": "Bearer " + live + "A",
		"a session too short": "Bearer " + live[1:], "a session sent as Basic": "Basic " + live,
		"a made-up session sent as Basic": "Basic " + made,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			_, err := call(t.Context(), apiv1connect.DeviceServiceListProcedure, authorization)
			if !errors.Is(err, session.ErrSignIn) {
				t.Fatalf("the call = %v, want %v", err, session.ErrSignIn)
			}
			if form, holds := sink.FindSentinel(err.Error()); holds || strings.Contains(err.Error(), live) {
				t.Errorf("the refusal quotes the session %s: %v", form, err)
			}
		})
	}
}

// heard serves AuthService and StateService: each method hands heard the Authorization headers its call reached it
// with, then answers.
type heard chan []string

func (h heard) hear(ctx context.Context) {
	call, _ := connect.CallInfoForHandlerContext(ctx)
	h <- call.RequestHeader().Values("Authorization")
}

func (h heard) SignIn(ctx context.Context, _ apiv1server.SignInRequest) (*apiv1.SignInResponse, error) {
	h.hear(ctx)
	return &apiv1.SignInResponse{}, nil
}

func (h heard) SignOut(ctx context.Context, _ apiv1server.SignOutRequest) (*apiv1.SignOutResponse, error) {
	h.hear(ctx)
	return &apiv1.SignOutResponse{}, nil
}

func (h heard) DeleteAccount(ctx context.Context, _ apiv1server.DeleteAccountRequest) (
	*apiv1.DeleteAccountResponse, error,
) {
	h.hear(ctx)
	return &apiv1.DeleteAccountResponse{}, nil
}

func (h heard) GetState(ctx context.Context, _ apiv1server.GetStateRequest) (*apiv1.GetStateResponse, error) {
	h.hear(ctx)
	return &apiv1.GetStateResponse{}, nil
}

// The gate takes the session token off every call before anything after it reads the call: a call it admits reaches
// its handler with no Authorization header, whether the call needed the session, as GetState does, or not, as SignIn.
func TestNoHandlerSeesTheSessionToken(t *testing.T) {
	t.Parallel()
	ctx, f := t.Context(), control.Open(t)
	live, _, err := handler.SignIn(ctx, f, "user-1", apiv1.Provider_PROVIDER_DEV)
	if err != nil {
		t.Fatal(err)
	}
	logger := logging.New(io.Discard)
	handlers := make(heard, 1)
	mux := api.NewMux(logger, session.Gate(f))
	api.Mount(mux, apiv1server.NewAuthServiceHandler, apiv1server.AuthServer(handlers))
	api.Mount(mux, apiv1server.NewStateServiceHandler, apiv1server.StateServer(handlers))
	ts := endpoint.Serve(mux, logger)
	t.Cleanup(ts.Close)
	bearer, info := connect.NewClientContext(ctx)
	info.RequestHeader().Set("Authorization", "Bearer "+live)
	states := apiv1connect.NewStateServiceClient(ts.Client(), ts.URL)
	auth := apiv1connect.NewAuthServiceClient(ts.Client(), ts.URL)
	signIn := &apiv1.SignInRequest{
		Provider: apiv1.Provider_PROVIDER_DEV, IdToken: "an ID token", Nonce: rand.Text(),
		Device: &apiv1.DeviceDescription{Platform: apiv1.Platform_PLATFORM_IOS, Model: "iPhone18,1"},
	}
	for name, call := range map[string]func() error{
		"GetState": func() error {
			_, err := states.GetState(bearer, &apiv1.GetStateRequest{})
			return err
		},
		"SignIn": func() error {
			_, err := auth.SignIn(bearer, signIn)
			return err
		},
	} {
		if err := call(); err != nil {
			t.Fatalf("%s with a live session = %v, want it served", name, err)
		}
		if got := <-handlers; len(got) != 0 {
			t.Errorf("%s with a live session reached its handler with %d Authorization headers, want none", name, len(got))
		}
	}
}

// A call the gate admits without a session costs whoever makes it nothing, so it reads no more of a body than its
// schema allows: each such procedure's request is bounded (apiv1server.ReadBytesMax), within the limit every service
// shares.
func TestEveryCallWithoutASessionHasItsSchemasReadLimit(t *testing.T) {
	t.Parallel()
	if len(procedure.ListSessionless()) == 0 {
		t.Fatal("no call is admitted without a session, so SignIn cannot be made")
	}
	for _, name := range procedure.ListSessionless() {
		n, ok := apiv1server.ReadBytesMax(name)
		if !ok || n >= api.RequestBytesMax {
			t.Errorf("%s, admitted without a session, reads %d bytes, bounded %t; want its schema to bound it under %d",
				name, n, ok, api.RequestBytesMax)
		}
	}
}

// The core ends its session on the SignedOut detail alone, since a failed provider token can also answer Unauthenticated.
func TestARefusalSaysSignedOut(t *testing.T) {
	t.Parallel()
	err := session.RefuseSignedOut()
	var refused *connect.Error
	if !errors.As(err, &refused) || !errors.Is(err, session.ErrSignIn) {
		t.Fatalf("RefuseSignedOut = %v, want a *connect.Error wrapping ErrSignIn", err)
	}
	if refused.Code() != connect.CodeUnauthenticated {
		t.Errorf("refusal code = %v, want Unauthenticated", refused.Code())
	}
	if count := len(refused.Details()); count != 1 {
		t.Fatalf("refusal has %d details, want one SignedOut", count)
	}
	if !host.FindSignedOut(err) {
		t.Error("the refusal's detail did not decode as SignedOut")
	}
}

// Each refusal is the call's own: a header a handler sets on one never reaches another call refused, as it would if
// they shared one *connect.Error, whose headers Connect writes on every answer that returns it.
func TestEachRefusalIsItsCallsOwn(t *testing.T) {
	t.Parallel()
	first, firstOK := session.RefuseSignedOut().(*connect.Error)
	second, secondOK := session.RefuseSignedOut().(*connect.Error)
	if !firstOK || !secondOK {
		t.Fatal("each refusal must be a *connect.Error so it can carry headers")
	}
	first.Meta().Set("Retry-After", "10")
	if first == second {
		t.Error("two refusals share one error")
	}
	if got := second.Meta().Get("Retry-After"); got != "" {
		t.Errorf("the next refusal carries the header the first was given, %q", got)
	}
}

// A call the gate admitted runs as someone, so a context without a caller is a programming error: ReadCaller panics
// rather than run the call as no one.
func TestCallerOfPanicsWithoutACaller(t *testing.T) {
	t.Parallel()
	defer func() {
		if recover() == nil {
			t.Error("CallerOf returned without a caller, want a panic")
		}
	}()
	session.ReadCaller(t.Context())
}
