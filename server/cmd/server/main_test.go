package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"maps"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"connectrpc.com/connect"

	"telephone.computer/server"
	"telephone.computer/server/api"
	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/config"
	"telephone.computer/server/harness/disk"
	"telephone.computer/server/identity/oidc"
	"telephone.computer/server/replica"
	"telephone.computer/server/store"
	"telephone.computer/server/store/control"
	"telephone.computer/server/store/tenant"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/logging"
)

// buildEnvironment returns a staging server's over the data directory dir, replicated to the directory replica,
// listening on a free local port, with more set over it.
func buildEnvironment(dir, replica string, more map[string]string) map[string]string {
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
	return server.Run(ctx, cfg, logger, ready)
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
	controlFiles, err := database.ListFilesToMigrate(control.Migrations)
	if err != nil {
		t.Fatal(err)
	}
	tenantFiles, err := database.ListFilesToMigrate(tenant.Migrations)
	if err != nil {
		t.Fatal(err)
	}

	env := buildEnvironment(dir, t.TempDir(), nil)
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
	env := buildEnvironment(dir, t.TempDir(), nil)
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

// signInDev returns a Mac signing in as subject with a dev token signed with the sentinel as the key.
func signInDev(subject string) (*apiv1.SignInRequest, error) {
	req, err := oidc.SignInDev([]byte(sink.Sentinel), subject)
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
	log := sink.New(t)
	url, stop, err := boot(buildEnvironment(t.TempDir(), t.TempDir(), map[string]string{"DEV_SIGN_IN_KEY": sink.Sentinel}), log)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := stop(); err != nil {
			t.Errorf("the server stopped with %v, want a clean drain", err)
		}
	})
	req, err := signInDev("agent-" + sink.Sentinel)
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
	if form, holds := sink.FindSentinel(err.Error()); holds {
		t.Errorf("the refusal quotes the session, %s: %v", form, err)
	}
	made := &http.Client{Transport: bearer{strings.Repeat(sink.Sentinel, 2)[:len(signedIn.GetSessionToken())]}}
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

// The dev client's first Space through the binary's own wiring: on staging, whose payment bypass server/fly.toml turns
// on, the Space is paid for at once, GetState over GET shows it under a new ETag, and the same ETag then
// answers 304.
func TestTheBypassPaysForTheDevClientsSpaceOnStaging(t *testing.T) {
	t.Parallel()
	url, stop, err := boot(buildEnvironment(t.TempDir(), t.TempDir(), map[string]string{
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
	req, err := signInDev("agent-1")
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
	dev := map[string]string{"DEV_SIGN_IN_KEY": sink.Sentinel}
	url, stop, err := boot(buildEnvironment(t.TempDir(), t.TempDir(), dev), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := stop(); err != nil {
			t.Errorf("the server stopped with %v, want a clean drain", err)
		}
	})
	req, err := signInDev("agent-1")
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
	keyed := buildEnvironment(t.TempDir(), t.TempDir(), production)
	keyed["DEV_SIGN_IN_KEY"] = sink.Sentinel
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
	if form, holds := sink.FindSentinel(err.Error()); holds {
		t.Errorf("the refusal quotes the key, %s: %v", form, err)
	}
	log := sink.New(t)
	url, stop, err := boot(buildEnvironment(t.TempDir(), t.TempDir(), production), log)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := stop(); err != nil {
			t.Errorf("the server stopped with %v, want a clean drain", err)
		}
	})
	req, err := signInDev("agent-1")
	if err != nil {
		t.Fatal(err)
	}
	_, err = apiv1connect.NewAuthServiceClient(http.DefaultClient, url).SignIn(t.Context(), req)
	if connect.CodeOf(err) != connect.CodeUnauthenticated || !strings.Contains(err.Error(), "does not offer that provider") {
		t.Fatalf("a dev sign-in on production = %v, want Unauthenticated: the provider is not offered", err)
	}
	sink.Clean(t, log, `"msg":"identity","offered":["`+apiv1.Provider_PROVIDER_GOOGLE.String()+`"]}`)
}

const (
	deletedUser = "00000000-0000-4000-8000-0000000000d1"
	keptUser    = "00000000-0000-4000-8000-0000000000c1"
)

// prepareLostHost makes dir the data directory of a host about to be lost, and copies it into the replica in bucket:
// control.db, whose deletion log names deletedUser, and the tenant files of deletedUser, whose erasure had not reached
// the bucket, and of keptUser, each holding a row.
func prepareLostHost(ctx context.Context, dir, bucket string) error {
	v := disk.Volume{Users: []string{deletedUser, keptUser}, Deleted: []string{deletedUser}}
	if err := v.Build(ctx, dir); err != nil {
		return err
	}
	return replica.New(config.Replica{Dir: bucket}, dir, logging.New(io.Discard)).Sync(ctx)
}

// Access removed stays removed when the host is lost: an unassignment, then a revocation, each the last write before
// its host is lost, answers only once the bucket holds it, so the boot that restores the bucket on a new volume right
// after shows the chat unassigned, then refuses the revoked session. The passes on their schedule copy nothing
// meanwhile: each host is lost well within ControlEvery of its boot.
func TestRemovedAccessStaysRemovedWhenTheHostIsLost(t *testing.T) {
	t.Parallel()
	bucket := t.TempDir()
	dev := map[string]string{"DEV_SIGN_IN_KEY": sink.Sentinel}
	url, stop, err := boot(buildEnvironment(t.TempDir(), bucket, dev), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	sessions := make([]*http.Client, 3) // the phone's, the lost device's, and a spare one's
	for i := range sessions {
		req, err := signInDev("agent-1")
		if err != nil {
			t.Fatal(errors.Join(err, stop()))
		}
		res, err := apiv1connect.NewAuthServiceClient(http.DefaultClient, url).SignIn(t.Context(), req)
		if err != nil {
			t.Fatal(errors.Join(err, stop()))
		}
		sessions[i] = &http.Client{Transport: bearer{res.GetSessionToken()}}
	}
	phone, lost, spare := sessions[0], sessions[1], sessions[2]
	// revoke has the phone revoke the device whose session is held.
	revoke := func(url string, held *http.Client) error {
		listed, err := apiv1connect.NewDeviceServiceClient(held, url).List(t.Context(), &apiv1.DeviceServiceListRequest{})
		for _, d := range listed.GetDevices() {
			if d.GetCurrent() && err == nil {
				_, err = apiv1connect.NewDeviceServiceClient(phone, url).Revoke(t.Context(),
					&apiv1.DeviceServiceRevokeRequest{DeviceId: d.GetId()})
			}
		}
		return err
	}
	const id = "00000000-0000-4000-8000-0000000000a1"
	chat := canon.FormatChatKey("testnet", "login", "a")
	_, err = apiv1connect.NewSpaceServiceClient(phone, url).Create(t.Context(), &apiv1.SpaceServiceCreateRequest{
		SpaceId: id, Name: "Agents", Plan: apiv1.Plan_PLAN_TEAM, Chats: &apiv1.Chats{Keys: []string{chat}},
	})
	// Revoking the spare device lands a copy holding the phone, the lost device and the Space with its chat.
	err = errors.Join(err, revoke(url, spare))
	if err == nil {
		_, err = apiv1connect.NewSpaceServiceClient(phone, url).Unassign(t.Context(), &apiv1.SpaceServiceUnassignRequest{
			SpaceId: id, Chats: &apiv1.Chats{Keys: []string{chat}},
		})
	}
	if err := errors.Join(err, stop()); err != nil {
		t.Fatal(err)
	}

	url, stop, err = boot(buildEnvironment(t.TempDir(), bucket, dev), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	got, err := apiv1connect.NewStateServiceClient(phone, url).GetState(t.Context(), &apiv1.GetStateRequest{})
	if err != nil || len(got.GetSpaces()) != 1 || len(got.GetSpaces()[0].GetChats()) != 0 {
		t.Errorf("after the first restore, GetState = %v, %v; want the Space without its chat", got, err)
	}
	if err := errors.Join(revoke(url, lost), stop()); err != nil {
		t.Fatal(err)
	}

	url, stop, err = boot(buildEnvironment(t.TempDir(), bucket, dev), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := stop(); err != nil {
			t.Errorf("the server stopped with %v, want a clean drain", err)
		}
	})
	_, err = apiv1connect.NewDeviceServiceClient(lost, url).List(t.Context(), &apiv1.DeviceServiceListRequest{})
	if connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Errorf("after the second restore, the revoked session = %v; want Unauthenticated", err)
	}
	if _, err := apiv1connect.NewDeviceServiceClient(phone, url).List(t.Context(),
		&apiv1.DeviceServiceListRequest{}); err != nil {
		t.Errorf("after the second restore, the phone's session = %v; want it live", err)
	}
}

// A boot that restored control.db refuses an ID token issued before it, whose nonce the lost host may have taken after
// its last copy, and so does the next boot on that volume; a server that never restored lets the same token sign in.
func TestABootThatRestoredRefusesTokensIssuedBeforeIt(t *testing.T) {
	t.Parallel()
	req, err := signInDev("agent-1") // issued now, before any boot below
	if err != nil {
		t.Fatal(err)
	}
	bucket := t.TempDir()
	if err := prepareLostHost(t.Context(), t.TempDir(), bucket); err != nil {
		t.Fatal(err)
	}
	dev := map[string]string{"DEV_SIGN_IN_KEY": sink.Sentinel}
	restored := t.TempDir()
	for _, boots := range []string{"the boot that restored", "the next boot on its volume"} {
		url, stop, err := boot(buildEnvironment(restored, bucket, dev), io.Discard)
		if err != nil {
			t.Fatal(err)
		}
		_, err = apiv1connect.NewAuthServiceClient(http.DefaultClient, url).SignIn(t.Context(), req)
		if connect.CodeOf(err) != connect.CodeUnauthenticated || !strings.Contains(err.Error(), oidc.ErrIssuedAt.Error()) {
			t.Errorf("%s: a token issued before the restore = %v; want Unauthenticated: %v", boots, err,
				oidc.ErrIssuedAt)
		}
		if err := stop(); err != nil {
			t.Fatal(err)
		}
	}
	url, stop, err := boot(buildEnvironment(t.TempDir(), t.TempDir(), dev), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	_, err = apiv1connect.NewAuthServiceClient(http.DefaultClient, url).SignIn(t.Context(), req)
	if err := errors.Join(err, stop()); err != nil {
		t.Errorf("the same token on a server that never restored = %v; want it signed in", err)
	}
}

// A boot on an empty volume restores the replica before it serves, and erases what it brought back of a deleted
// user, the copy in the bucket too, so a deleted account stays deleted however often the host is lost.
func TestABootOnANewVolumeRestoresAndKeepsDeletedUsersDeleted(t *testing.T) {
	t.Parallel()
	bucket := t.TempDir()
	if err := prepareLostHost(t.Context(), t.TempDir(), bucket); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	env := buildEnvironment(dir, bucket, nil)
	var log strings.Builder
	ctx, cancel := context.WithCancel(t.Context())
	addrs, done := make(chan net.Addr, 1), make(chan error, 1)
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
	if err != nil || res.Body.Close() != nil || res.StatusCode != http.StatusOK ||
		strings.Contains(string(body), "restored") || strings.Contains(string(body), "copying") {
		t.Errorf("healthz answered %d %q, %v; want 200 and no count of what was restored or copied", res.StatusCode,
			body, err)
	}
	cancel()
	if err := <-done; err != nil {
		t.Fatal(err)
	}

	tenants, err := store.ListTenantFiles(dir)
	if err != nil || !slices.Equal(tenants, []string{keptUser}) {
		t.Fatalf("the volume holds the tenant files of %q, %v; want %s's alone", tenants, err, keptUser)
	}
	if found, err := disk.ReadRows(t.Context(), store.FormatTenantFilePath(dir, keptUser)); err != nil ||
		!slices.Equal(found, []string{keptUser}) {
		t.Errorf("the restored tenant file holds %q, %v; want its row", found, err)
	}
	if _, err := os.Stat(filepath.Join(bucket, replica.FormatTenantKey(deletedUser))); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("the deleted user's copy is still in the bucket: %v", err)
	}
	for _, want := range []string{`"msg":"restored","files":3`, `"erased":1}`} {
		if !strings.Contains(log.String(), want) {
			t.Errorf("the log does not say %s:\n%s", want, log.String())
		}
	}
}
