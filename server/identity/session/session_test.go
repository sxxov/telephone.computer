package session_test

import (
	"context"
	"crypto/rand"
	"database/sql"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"

	"connectrpc.com/connect"

	"telephone.computer/server/api"
	"telephone.computer/server/api/apitest"
	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/logging"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/digest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/sqlitetest"
	"telephone.computer/shared/sqltx"
)

// control is control.db as the server opens it.
var control = sqlitetest.New(store.OpenControl)

// signedIn adds to f a user with a device whose session token is token, as SignIn leaves them, and returns who a call
// carrying it runs as.
func signedIn(ctx context.Context, f *sqltx.File, token string) (session.Caller, error) {
	caller := session.Caller{User: "user-1", Device: "device-1"}
	err := f.Write(ctx, func(tx *sql.Tx) error {
		q := controldb.New(tx)
		err := q.AddUser(ctx, controldb.AddUserParams{
			ID: caller.User, Provider: apiv1.Provider_PROVIDER_DEV, Subject: "subject-1", CreatedAt: 1,
		})
		if err != nil {
			return err
		}
		return q.AddDevice(ctx, controldb.AddDeviceParams{
			ID: caller.Device, UserID: caller.User, Session: digest.Sum(digest.Session, token),
			Platform: apiv1.Platform_PLATFORM_IOS, Model: "iPhone18,1", SignedInAt: 1,
		})
	})
	return caller, err
}

// The gate admits SignIn without a session, and every other call only with a live session as a bearer token, which
// the call then runs as. Any other header is refused with ErrSignIn before a handler, by its digest lookup alone, and
// the refusal quotes nothing the call carried.
func TestTheGateAdmitsOnlyALiveSession(t *testing.T) {
	t.Parallel()
	ctx, f := t.Context(), control.Open(t)
	live := rand.Text()
	want, err := signedIn(ctx, f, live)
	if err != nil {
		t.Fatal(err)
	}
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
	if got := session.CallerOf(admitted); got != want {
		t.Errorf("the call runs as %+v, want %+v", got, want)
	}
	made := strings.Repeat(logtest.Sentinel, 2)[:len(live)]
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
			if form, holds := logtest.Holds(err.Error()); holds || strings.Contains(err.Error(), live) {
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

func (h heard) GetState(ctx context.Context, _ apiv1server.GetStateRequest) (*apiv1.GetStateResponse, error) {
	h.hear(ctx)
	return &apiv1.GetStateResponse{}, nil
}

// The gate takes the session token off every call before anything after it reads the call: a call it admits reaches
// its handler with no Authorization header, whether the call needed the session, as GetState does, or not, as SignIn.
func TestNoHandlerSeesTheSessionToken(t *testing.T) {
	t.Parallel()
	ctx, f := t.Context(), control.Open(t)
	live := rand.Text()
	if _, err := signedIn(ctx, f, live); err != nil {
		t.Fatal(err)
	}
	logger := logging.New(io.Discard)
	handlers := make(heard, 1)
	mux := api.NewMux(logger, session.Gate(f))
	api.Mount(mux, apiv1server.NewAuthServiceHandler, apiv1server.AuthServer(handlers))
	api.Mount(mux, apiv1server.NewStateServiceHandler, apiv1server.StateServer(handlers))
	ts := apitest.Serve(mux, logger)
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
	if len(session.Public()) == 0 {
		t.Fatal("no call is admitted without a session, so SignIn cannot be made")
	}
	for _, procedure := range session.Public() {
		n, ok := apiv1server.ReadBytesMax(procedure)
		if !ok || n >= api.RequestBytesMax {
			t.Errorf("%s, admitted without a session, reads %d bytes, bounded %t; want its schema to bound it under %d",
				procedure, n, ok, api.RequestBytesMax)
		}
	}
}

// Each refusal is the call's own: a header a handler sets on one never reaches another call refused, as it would if
// they shared one *connect.Error, whose headers Connect writes on every answer that returns it.
func TestEachRefusalIsItsCallsOwn(t *testing.T) {
	t.Parallel()
	gate := session.Gate(control.Open(t))
	refuse := func() *connect.Error {
		_, err := gate(t.Context(), connect.Spec{Procedure: apiv1connect.DeviceServiceListProcedure}, connect.Peer{},
			http.Header{})
		var refused *connect.Error
		if !errors.As(err, &refused) || !errors.Is(err, session.ErrSignIn) {
			t.Fatalf("a call without a session = %v, want a *connect.Error wrapping ErrSignIn", err)
		}
		return refused
	}
	refuse().Meta().Set("Retry-After", "10")
	if got := refuse().Meta().Get("Retry-After"); got != "" {
		t.Errorf("the next refusal carries the header the first was given, %q", got)
	}
}

// A call the gate admitted runs as someone, so a context without a caller is a programming error: CallerOf panics
// rather than run the call as no one.
func TestCallerOfPanicsWithoutACaller(t *testing.T) {
	t.Parallel()
	defer func() {
		if recover() == nil {
			t.Error("CallerOf returned without a caller, want a panic")
		}
	}()
	session.CallerOf(t.Context())
}
