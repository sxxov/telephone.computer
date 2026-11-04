// Command server is the one server binary (RFC §7.1). It hardens its process (server/harden), leaving stderr to the
// logger and dropping root on Fly, before it touches the data directory, and reports each line it logs at Error to
// Sentry (server/sentry) when SENTRY_DSN is set. It restores the data directory from its replica if the volume is new,
// opens it, re-applying the deletion log and migrating every file, then serves the API and runs the deferred ticker,
// the replica and the alerts (server/alert) until SIGTERM or SIGINT, when it drains in-flight calls and closes
// control.db. A change the replica has not copied yet is copied by the next boot on the same volume.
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
	"sync"
	"syscall"
	"time"

	"telephone.computer/server/alert"
	"telephone.computer/server/api"
	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/config"
	"telephone.computer/server/deferred"
	"telephone.computer/server/harden"
	"telephone.computer/server/identity"
	"telephone.computer/server/identity/idtoken"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/logging"
	"telephone.computer/server/replica"
	"telephone.computer/server/sentry"
	"telephone.computer/server/spaces"
	"telephone.computer/server/state"
	"telephone.computer/server/store"
	"telephone.computer/shared/direct"
)

// killTimeout is how long Fly waits after the stop signal before it kills the process: its default
// kill_timeout, which server/fly.toml leaves unset.
const killTimeout = 5 * time.Second

// drainTimeout bounds how long in-flight calls may finish after the signal, leaving a second of killTimeout
// to close control.db and send the last error reports.
const drainTimeout = killTimeout - time.Second

// reportsTimeout bounds how long the last error reports may take to send once the server has stopped: half
// of what drainTimeout leaves of killTimeout.
const reportsTimeout = (killTimeout - drainTimeout) / 2

func main() {
	logs, filter, err := harden.Output() // only the logger writes to stderr
	if err != nil {
		logging.New(os.Stderr).Error("server stopped", logging.Attr.Err(err))
		os.Exit(1)
	}
	logger := logging.New(logs)
	go filter(logger)
	logging.SetDefault(logger) // a dependency's log or slog line keeps its level, never its text
	cfg, err := config.Load(os.Getenv)
	if err == nil {
		err = harden.Process(cfg.DataDir)
	}
	reports := sentry.New(cfg.Reports, &http.Client{Transport: direct.Transport()}, logger)
	if err == nil {
		if !reports.On() {
			logger.Warn("error reports are off: SENTRY_DSN is not set")
		}
		logger = logging.NewReporting(logs, reports)
		logging.SetDefault(logger)
		ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
		err = run(ctx, cfg, logger, nil)
		stop()
	}
	if err != nil {
		logger.Error("server stopped", logging.Attr.Err(err))
	}
	ctx, cancel := context.WithTimeout(context.Background(), reportsTimeout)
	if closeErr := reports.Close(ctx); closeErr != nil {
		logger.Warn("error reports not all sent", logging.Attr.Err(closeErr))
	}
	cancel()
	if err != nil {
		os.Exit(1)
	}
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
	ids := identity.New(data.Control, tokens, copies.Landed, cfg.PublicURL, logger)
	mux := api.NewMux(logger, session.Gate(data.Control))
	mux.Handle("GET /healthz", api.Healthz(data.Marker, boot, func() string { return copies.Status().String() }, logger))
	// Each Connect service mounts here, through its generated server package, whose handlers read no more of a request
	// than its schema allows (apiv1server.ReadBytesMax).
	api.Mount(mux, apiv1server.NewAuthServiceHandler, apiv1server.AuthServer(ids))
	api.Mount(mux, apiv1server.NewDeviceServiceHandler, apiv1server.DeviceServer(ids))
	api.Mount(mux, apiv1server.NewStateServiceHandler, apiv1server.StateServer(state.New(data.Control)))
	// Dev and staging pay for a dev sign-in's Space at once; production offers no dev provider.
	api.Mount(mux, apiv1server.NewSpaceServiceHandler, apiv1server.SpaceServer(
		spaces.New(data.Control, copies.Landed, cfg.Environment != config.Production)))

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
