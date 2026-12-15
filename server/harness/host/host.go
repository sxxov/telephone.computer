// Package host is the machine the server runs on, in the tests of the composed server (server.Run): the environment a
// staging host gives it, a boot on a free local port, and the dev client that signs in and calls with its session, as
// the apps do. A flow boots the server here and reads it through its Connect API alone.
package host

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"maps"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"telephone.computer/server"
	"telephone.computer/server/billing"
	"telephone.computer/server/chats"
	"telephone.computer/server/config"
	"telephone.computer/server/harness/disk"
	"telephone.computer/server/harness/endpoint"
	"telephone.computer/server/identity/oidc"
	"telephone.computer/server/llm"
	"telephone.computer/server/push"
	"telephone.computer/server/replica"
	"telephone.computer/server/reply"
	"telephone.computer/server/services"
	"telephone.computer/server/store"
	"telephone.computer/shared/database"
	"telephone.computer/shared/direct"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sensitive"
)

// DevKey is the dev sign-in key BuildEnvironment's more may set as DEV_SIGN_IN_KEY, which SignInDev signs with: the
// sentinel, so a key that reached a log or an answer fails sink's checks.
const DevKey = sink.Sentinel

// BuildEnvironment returns a staging server's environment over the data directory dir, replicated to the directory
// replica, listening on a free local port, with more set over it. Its OpenAI API key is the sentinel, so a key that
// reached a log or an answer fails sink's checks; no flow booted here reaches OpenAI.
func BuildEnvironment(dir, replica string, more map[string]string) map[string]string {
	env := map[string]string{
		"DATA_DIR": dir, "ADDR": "127.0.0.1:0", "REPLICA": "file://" + replica, "ENVIRONMENT": "staging",
		"PUBLIC_URL": "https://server.test", "OPENAI_API_KEY": sink.Sentinel,
	}
	maps.Copy(env, more)
	return env
}

// Serve loads env's configuration as the binary does, then runs the server with it until ctx ends.
func Serve(ctx context.Context, env map[string]string, logger *slog.Logger, ready func(net.Addr)) error {
	cfg, err := config.Load(func(k string) string { return env[k] })
	if err != nil {
		return err
	}
	return server.Run(ctx, cfg, logger, ready)
}

// Boot serves env's server, logging to out, and returns its URL once it listens, and stop, which ends it and returns
// how it ended. A boot that fails before it listens returns its error.
func Boot(env map[string]string, out io.Writer) (url string, stop func() error, err error) {
	ctx, cancel := context.WithCancel(context.Background())
	addrs := make(chan net.Addr, 1)
	done := make(chan error, 1)
	go func() {
		done <- Serve(ctx, env, logging.New(out), func(a net.Addr) { addrs <- a })
	}()
	select {
	case addr := <-addrs:
		return "http://" + addr.String(), func() error { cancel(); return <-done }, nil
	case err := <-done:
		cancel()
		return "", nil, err
	}
}

// NewClient returns a client of the server that calls as session's caller, as the apps call, or as no one when session
// is empty. It reaches the server directly, never through a proxy the environment names.
func NewClient(session string) *http.Client {
	if session == "" {
		return &http.Client{Transport: direct.NewTransport()}
	}
	return &http.Client{Transport: bearer{session: session, next: direct.NewTransport()}}
}

// bearer sends every request with session as its caller's.
type bearer struct {
	session string
	next    http.RoundTripper
}

func (b bearer) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("Authorization", "Bearer "+b.session)
	return b.next.RoundTrip(r)
}

// SignInDev returns a Mac signing in as subject with a dev token signed with DevKey.
func SignInDev(subject string) (*apiv1.SignInRequest, error) {
	req, err := oidc.SignInDev([]byte(DevKey), subject)
	if err != nil {
		return nil, err
	}
	req.Device = &apiv1.DeviceDescription{Platform: apiv1.Platform_PLATFORM_MACOS, Model: "Mac16,1"}
	return req, nil
}

// SeedReplica builds v in dir, a host's data directory, and copies it into the replica in the directory bucket, as the
// server's passes copy a host's volume: the bucket a lost host leaves for the next boot to restore.
func SeedReplica(ctx context.Context, v disk.Volume, dir, bucket string) error {
	if err := v.Build(ctx, dir); err != nil {
		return err
	}
	return replica.New(config.Replica{Dir: bucket}, dir, logging.New(io.Discard)).Sync(ctx)
}

// HasCopy reports whether the replica in the directory bucket holds a copy of user's tenant file.
func HasCopy(bucket, user string) (bool, error) {
	_, err := os.Stat(filepath.Join(bucket, replica.FormatTenantKey(user)))
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	return err == nil, err
}

// BootMux boots the server's mux as server.Run builds it, over a new data directory replicated to a directory
// bucket, offering the dev provider and the payment bypass, with its model gateway sending through models and
// recording to the usage ledger. The replica runs as server.Run runs it, so a call that removes access answers once
// the bucket holds it. It returns the server's URL and its control.db, which close when t ends.
//
// The binary's gateway reaches OpenAI itself, so a flow whose windows run the pipeline serves here rather than at Boot,
// to hand the gateway a stub.
func BootMux(t testing.TB, models *http.Client, logger *slog.Logger) (url string, control *database.File) {
	dir := t.TempDir()
	boot := time.Now()
	data, err := store.Open(t.Context(), dir, boot, func(context.Context, string) error { return nil })
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := data.Close(); err != nil {
			t.Error(err)
		}
	})
	copies := replica.New(config.Replica{Dir: t.TempDir()}, dir, logger)
	var running sync.WaitGroup
	running.Go(func() { copies.Run(t.Context()) })
	t.Cleanup(running.Wait) // t's context ends before its cleanups, and this one runs before the data closes
	gateway := llm.New(models, sensitive.NewSecret(sink.Sentinel), chats.NewLedger(data.Control, logger))
	windows := chats.New(data.Control, data.Tenants, boot, gateway, copies, logger)
	cfg := config.Config{PublicURL: "https://server.test", PaymentBypass: true,
		Identity: config.Identity{DevKey: sensitive.NewSecret(DevKey)}}
	tokens := oidc.New(cfg.Identity, time.Time{}, nil, logger)
	bills := billing.New(config.StoreBilling{}, data.Control, tokens, nil, nil, logger)
	replies := reply.New(data.Control, data.Tenants, gateway, logger)
	ts := endpoint.Serve(services.BuildMux(data.Control, tokens, bills, windows, replies, copies.AwaitLanded, cfg,
		push.Gateways{}, logger), logger)
	t.Cleanup(ts.Close)
	return ts.URL, data.Control
}
