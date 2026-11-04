package main

import (
	"context"
	"io"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/api"
	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/config"
	"telephone.computer/server/identity"
	"telephone.computer/server/identity/idtoken"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/logging"
	"telephone.computer/server/spaces"
	"telephone.computer/server/state"
	"telephone.computer/server/store"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/sensitive"
	"telephone.computer/shared/sqlitetest"
)

// control is control.db as the server opens it.
var control = sqlitetest.New(store.OpenControl)

// key is the tests' dev sign-in key: the sentinel, so a key quoted in the output fails the test.
var key = []byte(logtest.Sentinel)

// The key is made once, as long as a dev key must be, readable by its owner alone; a second run keeps it.
func TestTheKeyIsMadeOnceAndKeptPrivate(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "server", ".dev", "dev-sign-in-key")
	if err := ensureKey(path); err != nil {
		t.Fatal(err)
	}
	first, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := ensureKey(path); err != nil {
		t.Fatal(err)
	}
	again, err := os.ReadFile(path)
	if err != nil || string(again) != string(first) {
		t.Errorf("a second run left %q, %v; want the first key kept", again, err)
	}
	fi, err := os.Stat(path)
	if err != nil || fi.Mode().Perm() != 0o600 || len(first) < config.DevKeyBytesMin || strings.ContainsAny(string(first), "\n ") {
		t.Errorf("the key is %d bytes, mode %v, %v; want at least %d on one line, its owner's alone", len(first),
			fi.Mode().Perm(), err, config.DevKeyBytesMin)
	}
}

// Seeding a dev server gives the dev user the Space, paid for, with Select All on, and leaves no device of its own
// signed in; seeding again changes nothing. Neither run says the key.
func TestSeedGivesTheDevUserTheirSpaceOnce(t *testing.T) {
	t.Parallel()
	f := control.Open(t)
	logger := logging.New(io.Discard)
	tokens := idtoken.New(config.Identity{DevKey: sensitive.NewSecret(string(key))}, time.Time{}, nil, logger)
	landed := func(context.Context) error { return nil }
	mux := api.NewMux(logger, session.Gate(f))
	ids := identity.New(f, tokens, landed, "https://server.test", logger)
	api.Mount(mux, apiv1server.NewAuthServiceHandler, apiv1server.AuthServer(ids))
	api.Mount(mux, apiv1server.NewDeviceServiceHandler, apiv1server.DeviceServer(ids))
	api.Mount(mux, apiv1server.NewSpaceServiceHandler, apiv1server.SpaceServer(spaces.New(f, landed, true)))
	api.Mount(mux, apiv1server.NewStateServiceHandler, apiv1server.StateServer(state.New(f)))
	ts := httptest.NewServer(mux)
	t.Cleanup(ts.Close)

	var out strings.Builder
	for range 2 {
		if err := seed(t.Context(), ts.Client(), ts.URL, key, &out); err != nil {
			t.Fatal(err)
		}
	}
	if form, holds := logtest.Holds(out.String()); holds {
		t.Errorf("the output says the key, %s: %s", form, out.String())
	}
	if lines := strings.Split(strings.TrimSpace(out.String()), "\n"); len(lines) != 2 || lines[0] != lines[1] ||
		!strings.Contains(lines[0], "Space Dev ("+SpaceID+"): paid for true, Select All true") {
		t.Errorf("seed said %q; want the same Space, paid for with Select All on, both times", out.String())
	}

	// The dev client signs in as the dev user and finds the Space, and the only device signed in is its own.
	nonce := "the dev client's nonce"
	token, err := idtoken.SignDev(key, Subject, nonce, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	signedIn, err := apiv1connect.NewAuthServiceClient(ts.Client(), ts.URL).SignIn(t.Context(), &apiv1.SignInRequest{
		Provider: apiv1.Provider_PROVIDER_DEV, IdToken: token, Nonce: nonce,
		Device: &apiv1.DeviceDescription{Platform: apiv1.Platform_PLATFORM_MACOS, Model: "Mac16,1"},
	})
	if err != nil {
		t.Fatal(err)
	}
	ctx, call := connect.NewClientContext(t.Context())
	call.RequestHeader().Set("Authorization", "Bearer "+signedIn.GetSessionToken())
	got, err := apiv1connect.NewStateServiceClient(ts.Client(), ts.URL).GetState(ctx, &apiv1.GetStateRequest{})
	if err != nil || len(got.GetSpaces()) != 1 || got.GetSpaces()[0].GetId() != SpaceID {
		t.Errorf("the dev client's GetState = %v, %v; want the one Space", got, err)
	}
	devices, err := apiv1connect.NewDeviceServiceClient(ts.Client(), ts.URL).List(ctx, &apiv1.DeviceServiceListRequest{})
	if err != nil || len(devices.GetDevices()) != 1 {
		t.Errorf("the dev user's devices = %v, %v; want the dev client's alone", devices, err)
	}
}
