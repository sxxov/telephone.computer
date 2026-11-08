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
	"telephone.computer/server/config"
	"telephone.computer/server/deferred"
	"telephone.computer/server/harden"
	"telephone.computer/server/identity/idtoken"
	"telephone.computer/server/logging"
	"telephone.computer/server/replica"
	"telephone.computer/server/sentry"
	"telephone.computer/server/services"
	"telephone.computer/server/store"
	"telephone.computer/shared/direct"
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

// trimmed fails unless the binary, whose build information debug.ReadBuildInfo gives as info and ok, was built with
// -trimpath, as server/Dockerfile and mise's GOFLAGS build it. Only such a build prints each frame's file as its import
// path: one built without it, as `go run` builds it outside mise, prints where the machine that built it keeps each
// file, under a user's home, which every panic's and crash's report would carry to Sentry.
func trimmed(info *debug.BuildInfo, ok bool) error {
	if ok && slices.Contains(info.Settings, debug.BuildSetting{Key: "-trimpath", Value: "true"}) {
		return nil
	}
	return errors.New("SENTRY_DSN is set, but the binary was built without -trimpath: its reports would name where " +
		"this machine keeps each file")
}

// start runs the binary as args say, with its configuration from getenv, and returns its exit code. Without args, as
// Fly starts it, it is the monitor: once hardened, so never as root, it runs the server and reports its crash (watch),
// for as long as sentry.Timeout lets the report take. With the one argument serving, it is the server: it keeps its
// crash output for the monitor (keepCrashes), then runs, telling ready, unless nil, its address once it is listening.
// Either refuses to boot with error reports on from a build without -trimpath (trimmed).
func start(args []string, getenv func(string) string, ready func(net.Addr)) int {
	logs, filter, err := harden.Output() // only the logger writes to stderr
	if err != nil {
		logging.New(os.Stderr).Error("server stopped", logging.Attr.Err(err))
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
	if err == nil && cfg.Reports.On() {
		err = trimmed(debug.ReadBuildInfo())
	}
	if err == nil {
		err = harden.Process(cfg.DataDir)
	}
	reports := sentry.New(cfg.Reports, &http.Client{Transport: direct.Transport()}, logger)
	code, sending := 0, reportsTimeout
	if err == nil {
		if !reports.On() && server {
			logger.Warn("error reports are off: SENTRY_DSN is not set")
		}
		logger = logging.NewReporting(logs, reports)
		logging.SetDefault(logger)
		if server {
			ctx, stop := signal.NotifyContext(context.Background(), stopSignals...)
			err = run(ctx, cfg, logger, ready)
			stop()
		} else {
			code, err = watch(context.Background(), []string{serving}, logs, logger)
			sending = sentry.Timeout // the machine restarts once the monitor ends, so a crash's report has a request's time
		}
	}
	if err != nil {
		logger.Error("server stopped", logging.Attr.Err(err))
		code = max(code, 1)
	}
	ctx, cancel := context.WithTimeout(context.Background(), sending)
	if closeErr := reports.Close(ctx); closeErr != nil {
		logger.Warn("error reports not all sent", logging.Attr.Err(closeErr))
	}
	cancel()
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
		logger.Info("restored", logging.Attr.Files(restored.Files), logging.Attr.Bytes(restored.Bytes),
			logging.Attr.Elapsed(restored.Took))
	}
	// A restore goes back by up to a pass, losing the nonces the lost host took meanwhile: no ID token issued before it
	// signs in again.
	restoredAt, err := replica.RestoredAt(cfg.DataDir)
	if err != nil {
		return err
	}
	data, err := store.Open(ctx, cfg.DataDir, boot, copies.Erase)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, data.Close()) }()
	logger.Info("migrated", logging.Attr.Files(data.Tenants), logging.Attr.Applied(data.Applied),
		logging.Attr.Erased(data.Erased))

	tokens := idtoken.New(cfg.Identity, restoredAt, &http.Client{Transport: direct.Transport()}, logger)
	logger.Info("identity", logging.Attr.Offered(tokens.Offered()))
	mux := services.Mux(data.Control, tokens, copies.Landed, cfg, logger)
	mux.Handle("GET /healthz", api.Healthz(data.Marker, boot, func() string { return copies.Status().String() }, logger))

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
	ticker := deferred.New(data.Control, nil, logger)
	wg.Go(func() { ticker.Run(ctx) })
	wg.Go(func() { copies.Run(ctx) })
	wg.Go(func() { alert.Run(ctx, cfg.DataDir, copies, ticker, logger) })

	srv := api.NewServer(mux, logger)
	served := make(chan error, 1)
	go func() { served <- srv.Serve(listener) }()
	logger.Info("serving", logging.Attr.Listen(listener.Addr()))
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
	err = srv.Shutdown(drain)
	if served := <-served; !errors.Is(served, http.ErrServerClosed) {
		err = errors.Join(err, served)
	}
	return err
}
