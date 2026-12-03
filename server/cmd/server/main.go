// Command server is the one server binary (RFC §7.1), which runs as two processes: the monitor Fly starts, and the
// server, its child. Each hardens its process (server/harden), leaving stderr to the logger and dropping root on Fly
// before anything touches the data directory, and reports each line it logs at Error to Sentry (server/sentry) when
// SENTRY_DSN is set. The monitor then starts the server, passes it Fly's stop signals, and reports its crash, if it
// crashes, as one Error line of its frames, then ends as the server ended (monitor.go). The server restores the data
// directory from its replica if the volume is new, opens it, re-applying the deletion log and migrating every file,
// then serves the API and runs the deferred ticker, the replica and the alerts (server/alert) until SIGTERM or SIGINT,
// when it drains in-flight calls and closes control.db. A change the replica has not copied yet is copied by the next
// boot on the same volume.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"runtime/debug"
	"slices"
	"sync"
	"syscall"
	"time"

	"telephone.computer/server/alert"
	"telephone.computer/server/api"
	"telephone.computer/server/billing"
	"telephone.computer/server/config"
	"telephone.computer/server/deferred"
	serverv1 "telephone.computer/server/gen/server/v1"
	"telephone.computer/server/harden"
	"telephone.computer/server/identity"
	"telephone.computer/server/identity/oidc"
	"telephone.computer/server/push"
	"telephone.computer/server/push/fcm"
	"telephone.computer/server/replica"
	"telephone.computer/server/sentry"
	"telephone.computer/server/services"
	"telephone.computer/server/store"
	"telephone.computer/server/suggest"
	"telephone.computer/shared/direct"
	"telephone.computer/shared/logging"
)

// stopSignals stop the server, which drains first: Fly's SIGTERM, and SIGINT from a terminal. The monitor passes each
// on to the server, since Fly signals its own process alone.
var stopSignals = []os.Signal{syscall.SIGTERM, os.Interrupt}

// killTimeout is how long Fly waits after the stop signal before it kills the process: its default
// kill_timeout, which server/fly.toml leaves unset.
const killTimeout = 5 * time.Second

// drainTimeout bounds how long in-flight calls may finish after the signal, leaving a second of killTimeout
// to close control.db and send the last error reports.
const drainTimeout = killTimeout - time.Second

// reportsTimeout bounds how long the last error reports may take to send once the server has stopped: half
// of what drainTimeout leaves of killTimeout.
const reportsTimeout = (killTimeout - drainTimeout) / 2

func main() { os.Exit(start(os.Args[1:], os.Getenv, nil)) }

// start runs the binary as args say, with its configuration from getenv, and returns its exit code. Without args, as
// Fly starts it, it is the monitor: once hardened, so never as root, it runs the server and reports its crash
// (monitorServer), for as long as sentry.Timeout lets the report take. With the one argument serving, it is the server:
// it keeps its crash output for the monitor (keepCrashes), then runs, telling ready, unless nil, its address once it is
// listening. Either refuses to boot when its error reports cannot start (sentry.New), as from a build without
// -trimpath.
func start(args []string, getenv func(string) string, ready func(net.Addr)) int {
	logs, filter, err := harden.RedirectOutput() // only the logger writes to stderr
	if err != nil {
		logging.New(os.Stderr).Error("server stopped", logging.Attr.LogErr(err))
		return 1
	}
	logger := logging.New(logs)
	go filter(logger)
	logging.SetDefault(logger) // a dependency's log or slog line keeps its level, never its text
	server := slices.Equal(args, []string{serving})
	if server {
		err = keepCrashes(os.NewFile(crashFD, "crash"))
	}
	var cfg config.Config
	if err == nil {
		cfg, err = config.Load(getenv)
	}
	if err == nil {
		err = harden.Apply(cfg.DataDir)
	}
	var reports *sentry.Client
	if err == nil {
		reports, err = sentry.New(cfg.Reports, &http.Client{Transport: direct.NewTransport()}, logger)
	}
	code, sending := 0, reportsTimeout
	if err == nil {
		if !reports.IsOn() && server {
			logger.Warn("error reports are off: SENTRY_DSN is not set")
		}
		logger = logging.MakeReporting(logs, reports)
		logging.SetDefault(logger)
		if server {
			ctx, stop := signal.NotifyContext(context.Background(), stopSignals...)
			err = run(ctx, cfg, logger, ready)
			stop()
		} else {
			code, err = monitorServer(context.Background(), []string{serving}, logs, logger)
			sending = sentry.Timeout // the machine restarts once the monitor ends, so a crash's report has a request's time
		}
	}
	if err != nil {
		logger.Error("server stopped", logging.Attr.LogErr(err))
		code = max(code, 1)
	}
	if reports != nil {
		ctx, cancel := context.WithTimeout(context.Background(), sending)
		if closeErr := reports.Close(ctx); closeErr != nil {
			logger.Warn("error reports not all sent", logging.Attr.LogErr(closeErr))
		}
		cancel()
	}
	return code
}

// run boots with cfg and serves until ctx ends. ready, unless nil, is told the address once the server is listening,
// which is after every file is migrated.
func run(ctx context.Context, cfg config.Config, logger *slog.Logger, ready func(net.Addr)) (err error) {
	boot := time.Now()
	copies := replica.New(cfg.Replica, cfg.DataDir, logger)
	restored, err := copies.Restore(ctx)
	if err != nil {
		return fmt.Errorf("restore: %w", err)
	}
	if restored.Files > 0 {
		logger.Info("restored", logging.Attr.LogFiles(restored.Files), logging.Attr.LogBytes(restored.Bytes),
			logging.Attr.LogElapsed(restored.Took))
	}
	// A restore goes back by up to a pass, losing the nonces the lost host took meanwhile: no ID token issued before it
	// signs in again.
	restoredAt, err := replica.ReadRestoredMarker(cfg.DataDir)
	if err != nil {
		return err
	}
	data, err := store.Open(ctx, cfg.DataDir, boot, copies.Erase)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, data.Close()) }()
	logger.Info("migrated", logging.Attr.LogFiles(data.Migrated), logging.Attr.LogApplied(data.Applied),
		logging.Attr.LogErased(data.Erased))
	// The suggestion cache keeps nothing written before the last restore began: its rows may cite memories newer than
	// their tenant file's copy (RFC §7.2).
	if _, err := suggest.Expire(ctx, data.Control, restoredAt); err != nil {
		return err
	}
	// Every erasure not finished runs again, from its first step: a restart or a restore may have cut it short.
	if err := identity.RequeueErasure(ctx, data.Control, data.Unfinished, boot); err != nil {
		return err
	}
	// The server's one Tenants, which server/chats takes too once it mounts: an erasure closes a deleted user's file in
	// it to every holder.
	erasure := identity.NewErasure(data.Control, data.Tenants, copies.Erase)

	client := &http.Client{Transport: direct.NewTransport()}
	tokens := oidc.New(cfg.Identity, restoredAt, client, logger)
	logger.Info("identity", logging.Attr.LogOffered(tokens.ListOffered()))
	bills := billing.New(cfg.Billing, data.Control, tokens, billing.LoadAppleRoots(), client, logger)
	if !cfg.PaymentBypass {
		// Whatever the bypass paid for while it was on is paid for as the stores say from now.
		ended, err := bills.EndGrants(ctx)
		if err != nil {
			return err
		}
		if ended > 0 {
			logger.Info("grants ended", logging.Attr.LogEnded(ended))
		}
	}
	gateways := configureGateways(cfg)
	mux := services.BuildMux(data.Control, tokens, bills, copies.AwaitLanded, cfg, gateways, logger)
	mux.RouteWithoutBody("GET /healthz", api.ServeHealthz(data.ReadMarker, boot, func() string { return copies.ReadStatus().String() }, logger))
	bells := push.NewBells(data.Control, gateways)
	mux.RouteWithBody(push.Route, push.RelayBytesMax, bells.MakeRelay())

	listener, err := net.Listen("tcp", cfg.Addr)
	if err != nil {
		return err
	}
	// Deferred calls run last first: the ticker is stopped, then waited for, and only then is control.db closed, after
	// its last tick has recorded its outcome.
	var wg sync.WaitGroup
	defer wg.Wait()
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	ticker, err := deferred.New(data.Control, mapHandlers(bells, bills, erasure), logger)
	if err != nil {
		return err
	}
	wg.Go(func() { ticker.Run(ctx) })
	wg.Go(func() { copies.Run(ctx) })
	wg.Go(func() { store.RebuildSearch(ctx, data.Tenants, data.Rebuilding, logger) })
	wg.Go(func() { alert.Run(ctx, cfg.DataDir, copies, ticker, logger) })
	return listen(ctx, api.NewServer(mux, logger), listener, logger, ready)
}

// mapHandlers maps each kind of deferred work to what runs it.
func mapHandlers(bells *push.Bells, bills *billing.Service, erasure *identity.Erasure,
) map[serverv1.DeferredKind]deferred.Handler {
	return map[serverv1.DeferredKind]deferred.Handler{
		serverv1.DeferredKind_DEFERRED_KIND_DOORBELL:      bells.Send,
		serverv1.DeferredKind_DEFERRED_KIND_STORE_RECHECK: bills.Recheck,
		serverv1.DeferredKind_DEFERRED_KIND_ERASURE:       erasure.Run,
	}
}

// listen serves srv on listener until ctx ends, then lets in-flight calls finish within drainTimeout. ready, unless
// nil, is told the address once the server is listening.
func listen(ctx context.Context, srv *http.Server, listener net.Listener, logger *slog.Logger, ready func(net.Addr),
) error {
	served := make(chan error, 1)
	go func() { served <- srv.Serve(listener) }()
	logger.Info("serving", logging.Attr.LogListen(listener.Addr()))
	if ready != nil {
		ready(listener.Addr())
	}
	select {
	case err := <-served:
		return err
	case <-ctx.Done():
	}
	drain, cancelDrain := context.WithTimeout(context.WithoutCancel(ctx), drainTimeout)
	defer cancelDrain()
	err := srv.Shutdown(drain)
	if served := <-served; !errors.Is(served, http.ErrServerClosed) {
		err = errors.Join(err, served)
	}
	return err
}

// configureGateways returns the push gateways cfg configures: FCM's sender when FCM_SERVICE_ACCOUNT is set, which
// reaches Google directly, never through a proxy the environment names.
func configureGateways(cfg config.Config) push.Gateways {
	if !cfg.FCM.IsOn() {
		return push.Gateways{}
	}
	return push.Gateways{FCM: fcm.New(cfg.FCM, &http.Client{Transport: direct.NewTransport()})}
}

// serving is the one argument the monitor starts the server with. Fly starts the binary without it, as the monitor.
const serving = "serve"

// crashFD is the descriptor the server's crash pipe is on: the first after standard error, where ExtraFiles puts it.
const crashFD = 3

// keepCrashes has the runtime print a crash to f, the crash pipe, as well as to standard error, which
// harden.RedirectOutput drops. The pipe stays blocking (SetCrashOutput makes it so, through f.Fd()): the runtime writes
// a frame's name, each argument word and a value's every indent apart, and a pipe that dropped the writes it had no
// room for could leave an argument list as a frame, or a value's line unindented. A full pipe waits instead for the
// monitor, which reads it to its end and does nothing else; were the monitor gone, the write would fail at once, the
// pipe having no reader. Each line of a value the runtime prints is indented, so none can forge the header of a
// goroutine whose frames logging.Crash keeps.
func keepCrashes(f *os.File) error {
	return errors.Join(debug.SetCrashOutput(f, debug.CrashOptions{}), f.Close())
}
