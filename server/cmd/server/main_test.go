package main

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"maps"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"runtime/debug"
	"strings"
	"testing"

	"connectrpc.com/connect"

	"telephone.computer/server/api"
	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/config"
	"telephone.computer/server/identity/idtoken"
	"telephone.computer/server/logging"
	"telephone.computer/server/store/control"
	"telephone.computer/server/store/tenant"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/sqltx"
)

// environment is a staging server's over the data directory dir, replicated to the directory replica, listening on a
// free local port, with more set over it.
func environment(dir, replica string, more map[string]string) map[string]string {
	env := map[string]string{
		"DATA_DIR": dir, "ADDR": "127.0.0.1:0", "REPLICA": "file://" + replica, "ENVIRONMENT": "staging",
		"PUBLIC_URL": "https://server.test",
	}
	maps.Copy(env, more)
	return env
}

// serve loads env's configuration as main does, then runs the server with it.
func serve(ctx context.Context, env map[string]string, logger *slog.Logger, ready func(net.Addr)) error {
	cfg, err := config.Load(func(k string) string { return env[k] })
	if err != nil {
		return err
	}
	return run(ctx, cfg, logger, ready)
}

// The boot migrates every tenant file before it listens: the server is ready only after the last one.
func TestBootMigratesAThousandTenantFilesBeforeServing(t *testing.T) {
	t.Parallel()
	const tenants = 1000
	dir := t.TempDir()
	if err := os.Mkdir(filepath.Join(dir, "tenants"), 0o700); err != nil {
		t.Fatal(err)
	}
	for i := range tenants {
		name := fmt.Sprintf("00000000-0000-4000-8000-%012d.db", i)
		if err := os.WriteFile(filepath.Join(dir, "tenants", name), nil, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	controlFiles, err := sqltx.Files(control.Migrations)
	if err != nil {
		t.Fatal(err)
	}
	tenantFiles, err := sqltx.Files(tenant.Migrations)
	if err != nil {
		t.Fatal(err)
	}

	env := environment(dir, t.TempDir(), nil)
	var log strings.Builder
	ctx, cancel := context.WithCancel(t.Context())
	addrs := make(chan net.Addr, 1)
	done := make(chan error, 1)
	go func() {
		done <- serve(ctx, env, logging.New(&log), func(a net.Addr) { addrs <- a })
	}()
	var addr net.Addr
	select {
	case addr = <-addrs:
	case err := <-done:
		t.Fatalf("boot failed: %v", err)
	}
	res, err := http.Get("http://" + addr.String() + "/healthz")
	if err != nil {
		t.Fatal(err)
	}
	body, err := io.ReadAll(res.Body)
	if err != nil || res.Body.Close() != nil || res.StatusCode != http.StatusOK || !strings.HasPrefix(string(body), "volume ") {
		t.Fatalf("healthz answered %d %q, %v", res.StatusCode, body, err)
	}
	cancel()
	if err := <-done; err != nil {
		t.Fatalf("the server stopped with %v, want a clean drain", err)
	}

	migrated := fmt.Sprintf(`"msg":"migrated","files":%d,"applied":%d,"erased":0}`, tenants,
		len(controlFiles)+tenants*len(tenantFiles))
	at, serving := strings.Index(log.String(), migrated), strings.Index(log.String(), `"msg":"serving","addr":"127.0.0.1:`)
	if at < 0 || serving < at {
		t.Fatalf("the log should say %s, then that it is serving:\n%s", migrated, log.String())
	}
}

func TestBootFailsBeforeServingWhenAFileCannotMigrate(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	bad := filepath.Join(dir, "tenants", "00000000-0000-4000-8000-000000000001.db")
	if err := os.Mkdir(filepath.Dir(bad), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(bad, []byte(strings.Repeat("not a database ", 512)), 0o600); err != nil {
		t.Fatal(err)
	}
	env := environment(dir, t.TempDir(), nil)
	served := false
	err := serve(t.Context(), env, logging.New(io.Discard), func(net.Addr) { served = true })
	if err == nil || !strings.Contains(err.Error(), bad) || served {
		t.Fatalf("boot over a corrupt file: %v (served %v), want a failure naming it, before serving", err, served)
	}
}

// boot starts the server with env, and returns its URL and how to stop it, which drains it.
func boot(env map[string]string, out io.Writer) (url string, stop func() error, err error) {
	ctx, cancel := context.WithCancel(context.Background())
	addrs := make(chan net.Addr, 1)
	done := make(chan error, 1)
	go func() {
		done <- serve(ctx, env, logging.New(out), func(a net.Addr) { addrs <- a })
	}()
	select {
	case addr := <-addrs:
		return "http://" + addr.String(), func() error { cancel(); return <-done }, nil
	case err := <-done:
		cancel()
		return "", nil, err
	}
}

// bearer sends every request with session as its caller's.
type bearer struct{ session string }

func (b bearer) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("Authorization", "Bearer "+b.session)
	return http.DefaultTransport.RoundTrip(r)
}

// devSignIn is a Mac signing in as subject with a dev token signed with the sentinel as the key.
func devSignIn(subject string) (*apiv1.SignInRequest, error) {
	req, err := idtoken.DevSignIn([]byte(logtest.Sentinel), subject)
	if err != nil {
		return nil, err
	}
	req.Device = &apiv1.DeviceDescription{Platform: apiv1.Platform_PLATFORM_MACOS, Model: "Mac16,1"}
	return req, nil
}

// The dev client's path through the binary's own wiring: a dev token signs in on a staging server, its session lists
// the device and signs it out, and then the session is refused before its body is read, as is a made-up session that
// is the sentinel. Neither the answers nor the log hold the dev key, the token, the account or that session.
func TestADevSignInIsServedThroughTheGate(t *testing.T) {
	t.Parallel()
	log := logtest.New(t)
	url, stop, err := boot(environment(t.TempDir(), t.TempDir(), map[string]string{"DEV_SIGN_IN_KEY": logtest.Sentinel}), log)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := stop(); err != nil {
			t.Errorf("the server stopped with %v, want a clean drain", err)
		}
	})
	req, err := devSignIn("agent-" + logtest.Sentinel)
	if err != nil {
		t.Fatal(err)
	}
	signedIn, err := apiv1connect.NewAuthServiceClient(http.DefaultClient, url).SignIn(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}
	session := &http.Client{Transport: bearer{signedIn.GetSessionToken()}}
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
	if form, holds := logtest.Holds(err.Error()); holds {
		t.Errorf("the refusal quotes the session, %s: %v", form, err)
	}
	made := &http.Client{Transport: bearer{strings.Repeat(logtest.Sentinel, 2)[:len(signedIn.GetSessionToken())]}}
	_, err = apiv1connect.NewDeviceServiceClient(made, url).List(t.Context(), &apiv1.DeviceServiceListRequest{})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("List with a made-up session = %v, want Unauthenticated", err)
	}
	if form, holds := logtest.Holds(err.Error()); holds {
		t.Errorf("the refusal quotes the made-up session, %s: %v", form, err)
	}
	logtest.Clean(t, log, `"msg":"call","procedure":"`+apiv1connect.AuthServiceSignOutProcedure+`"`,
		`"msg":"call refused","procedure":"`+apiv1connect.DeviceServiceListProcedure+`"`)
}

// The dev client's first Space through the binary's own wiring: on staging, whose payment bypass server/fly.toml turns
// on, the Space is paid for at once, GetState over GET shows it under a new ETag, and the same ETag then answers 304.
func TestTheBypassPaysForTheDevClientsSpaceOnStaging(t *testing.T) {
	t.Parallel()
	url, stop, err := boot(environment(t.TempDir(), t.TempDir(), map[string]string{
		"DEV_SIGN_IN_KEY": logtest.Sentinel, "PAYMENT_BYPASS": "true",
	}), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := stop(); err != nil {
			t.Errorf("the server stopped with %v, want a clean drain", err)
		}
	})
	req, err := devSignIn("agent-1")
	if err != nil {
		t.Fatal(err)
	}
	signedIn, err := apiv1connect.NewAuthServiceClient(http.DefaultClient, url).SignIn(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}
	session := &http.Client{Transport: bearer{signedIn.GetSessionToken()}}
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
	dev := map[string]string{"DEV_SIGN_IN_KEY": logtest.Sentinel}
	url, stop, err := boot(environment(t.TempDir(), t.TempDir(), dev), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := stop(); err != nil {
			t.Errorf("the server stopped with %v, want a clean drain", err)
		}
	})
	req, err := devSignIn("agent-1")
	if err != nil {
		t.Fatal(err)
	}
	limit, ok := apiv1server.ReadBytesMax(apiv1connect.AuthServiceSignInProcedure)
	if !ok || limit >= api.RequestBytesMax {
		t.Fatalf("SignIn reads %d bytes, bounded %t; want fewer than the %d every service shares", limit, ok,
			api.RequestBytesMax)
	}
	req.IdToken = strings.Repeat("a", limit)
	_, err = apiv1connect.NewAuthServiceClient(http.DefaultClient, url).SignIn(t.Context(), req)
	if connect.CodeOf(err) != connect.CodeResourceExhausted {
		t.Fatalf("a SignIn of over %d bytes without a session = %v, want ResourceExhausted", limit, err)
	}
}

// A production server offers no dev provider: it refuses to boot with a dev key, and without one it says at boot what
// it offers, and refuses a dev token as a provider it does not offer.
func TestProductionHasNoDevProvider(t *testing.T) {
	t.Parallel()
	production := map[string]string{"ENVIRONMENT": "production", "GOOGLE_CLIENT_IDS": "client-1.apps.googleusercontent.com"}
	keyed := environment(t.TempDir(), t.TempDir(), production)
	keyed["DEV_SIGN_IN_KEY"] = logtest.Sentinel
	// Should the refusal regress, the server serves: the test fails then, and the server drains at once.
	ctx, cancel := context.WithCancel(t.Context())
	err := serve(ctx, keyed, logging.New(io.Discard), func(net.Addr) {
		t.Error("a production server with a dev key is serving")
		cancel()
	})
	cancel()
	if err == nil || !strings.Contains(err.Error(), "DEV_SIGN_IN_KEY is set, which production refuses") {
		t.Fatalf("a production boot with a dev key = %v, want it refused", err)
	}
	if form, holds := logtest.Holds(err.Error()); holds {
		t.Errorf("the refusal quotes the key, %s: %v", form, err)
	}
	log := logtest.New(t)
	url, stop, err := boot(environment(t.TempDir(), t.TempDir(), production), log)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := stop(); err != nil {
			t.Errorf("the server stopped with %v, want a clean drain", err)
		}
	})
	req, err := devSignIn("agent-1")
	if err != nil {
		t.Fatal(err)
	}
	_, err = apiv1connect.NewAuthServiceClient(http.DefaultClient, url).SignIn(t.Context(), req)
	if connect.CodeOf(err) != connect.CodeUnauthenticated || !strings.Contains(err.Error(), "does not offer that provider") {
		t.Fatalf("a dev sign-in on production = %v, want Unauthenticated: the provider is not offered", err)
	}
	logtest.Clean(t, log, `"msg":"identity","offered":["`+apiv1.Provider_PROVIDER_GOOGLE.String()+`"]}`)
}

// A binary reports to Sentry only if it was built with -trimpath, which prints each frame's file as its import path.
// One built without it, as `go run` builds it from a shell or an IDE without mise's GOFLAGS, prints where the machine
// that built it keeps each file, under a user's home, and every panic's and crash's event would carry that.
func TestReportsNeedABuildWithTrimpath(t *testing.T) {
	t.Parallel()
	fts5 := debug.BuildSetting{Key: "-tags", Value: "sqlite_fts5"}
	built := func(settings ...debug.BuildSetting) *debug.BuildInfo { return &debug.BuildInfo{Settings: settings} }
	for name, tc := range map[string]struct {
		info     *debug.BuildInfo // what debug.ReadBuildInfo gives, or nil when it gives nothing
		reported bool
	}{
		"a build with -trimpath": {
			info: built(fts5, debug.BuildSetting{Key: "-trimpath", Value: "true"}), reported: true,
		},
		"a build without it":                 {info: built(fts5)},
		"a build that turned it off":         {info: built(debug.BuildSetting{Key: "-trimpath", Value: "false"})},
		"a binary with no build information": {},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			err := trimmed(tc.info, tc.info != nil)
			if tc.reported && err != nil || !tc.reported && (err == nil || !strings.Contains(err.Error(), "-trimpath")) {
				t.Errorf("trimmed = %v, want it to refuse unless the build had -trimpath", err)
			}
		})
	}
}
