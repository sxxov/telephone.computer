// Command server is the one server binary (RFC §7.1). It reads its configuration, opens the data directory and
// migrates every file in it, then serves the API and runs the deferred ticker until SIGTERM or SIGINT, when it
// drains in-flight calls and closes control.db.
package main

import (
	"context"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"telephone.computer/server/api"
	"telephone.computer/server/config"
	"telephone.computer/server/deferred"
	"telephone.computer/server/logging"
	"telephone.computer/server/store"
)

// drainTimeout bounds how long in-flight calls may finish after the signal: under Fly's default kill_timeout of 5 s,
// leaving time to close control.db.
const drainTimeout = 4 * time.Second

func main() {
	logger := logging.New(os.Stderr)
	logging.SetDefault(logger) // a dependency's log or slog line keeps its level, never its text
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	err := run(ctx, os.Getenv, logger, nil)
	stop()
	if err != nil {
		logger.Error("server stopped", logging.Attr.Err(err))
		os.Exit(1)
	}
}

// run boots and serves until ctx ends. ready, unless nil, is told the address once the server is listening, which is
// after every file is migrated.
func run(ctx context.Context, getenv func(string) string, logger *slog.Logger, ready func(net.Addr)) (err error) {
	cfg, err := config.Load(getenv)
	if err != nil {
		return err
	}
	boot := time.Now()
	data, err := store.Open(ctx, cfg.DataDir, boot)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, data.Close()) }()
	logger.Info("migrated", logging.Attr.Files(data.Tenants), logging.Attr.Applied(data.Applied))

	mux := api.NewMux(logger)
	mux.Handle("GET /healthz", api.Healthz(data.Marker, boot, logger))
	// Each Connect service mounts here with its ticket, through its generated server package:
	// api.Mount(mux, apiv1server.NewStateServiceHandler, state).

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
	ticker := deferred.New(data.Control, nil, logger, time.Now)
	wg.Go(func() { ticker.Run(ctx) })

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
