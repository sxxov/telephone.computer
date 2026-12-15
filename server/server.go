// Package server is the one server binary: the API, ingest and the LLM gateway, Spaces and the suggestion cache,
// identity and billing, and the push relay, over a SQLite file per tenant.
//
// Run composes them, so the binary (cmd/server) and the server's flow tests (server/flows) boot the same server: the
// binary adds only its process around it, hardening, error reports and the monitor.
package server

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"sync"
	"time"

	"telephone.computer/server/alert"
	"telephone.computer/server/api"
	"telephone.computer/server/billing"
	"telephone.computer/server/chats"
	"telephone.computer/server/config"
	"telephone.computer/server/deferred"
	serverv1 "telephone.computer/server/gen/server/v1"
	"telephone.computer/server/identity"
	"telephone.computer/server/identity/oidc"
	"telephone.computer/server/llm"
	"telephone.computer/server/push"
	"telephone.computer/server/push/apns"
	"telephone.computer/server/push/fcm"
	"telephone.computer/server/replica"
	"telephone.computer/server/reply"
	"telephone.computer/server/services"
	"telephone.computer/server/store"
	"telephone.computer/server/suggest"
	"telephone.computer/shared/direct"
	"telephone.computer/shared/logging"
)

// KillTimeout is how long Fly waits after the stop signal before it kills the process: its default
// kill_timeout, which server/fly.toml leaves unset.
const KillTimeout = 5 * time.Second

// DrainTimeout bounds how long in-flight calls may finish after the signal, leaving a second of KillTimeout
// to close control.db and send the last error reports.
const DrainTimeout = KillTimeout - time.Second

// Run boots with cfg and serves until ctx ends. ready, unless nil, is told the address once the server is listening,
// which is after every file is migrated.
func Run(ctx context.Context, cfg config.Config, logger *slog.Logger, ready func(net.Addr)) (err error) {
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
	// Every invalidation an interrupted process left in flight ends as its own finish would have, and control.db is
	// checkpointed, before the ticker's erasures move epochs and before anything serves (RFC §7.6).
	cleared, err := suggest.FinishLeftInvalidations(ctx, data.Control)
	if err != nil {
		return err
	}
	if cleared > 0 {
		logger.Info("invalidations finished", logging.Attr.LogCleared(cleared))
	}
	// Every erasure not finished runs again, from its first step: a restart or a restore may have cut it short.
	if err := identity.RequeueErasure(ctx, data.Control, data.Unfinished, boot); err != nil {
		return err
	}
	// The server's one Tenants, which server/chats takes too: an erasure closes a deleted user's file in it to every
	// holder.
	erasure := identity.NewErasure(data.Control, data.Tenants, copies.Erase)
	models := llm.New(&http.Client{Transport: llm.NewTransport()}, cfg.OpenAIKey, chats.NewLedger(data.Control, logger))
	windows := chats.New(data.Control, data.Tenants, boot, models, copies, logger)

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
	replies := reply.New(data.Control, data.Tenants, models, logger)
	mux := services.BuildMux(data.Control, tokens, bills, windows, replies, copies.AwaitLanded, cfg, gateways, logger)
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

// listen serves srv on listener until ctx ends, then lets in-flight calls finish within DrainTimeout. ready, unless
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
	drain, cancelDrain := context.WithTimeout(context.WithoutCancel(ctx), DrainTimeout)
	defer cancelDrain()
	err := srv.Shutdown(drain)
	if served := <-served; !errors.Is(served, http.ErrServerClosed) {
		err = errors.Join(err, served)
	}
	return err
}

// configureGateways returns the push gateways cfg configures: FCM's sender when FCM_SERVICE_ACCOUNT is set, and APNs'
// when APNS_KEY is, each of which reaches its service directly, never through a proxy the environment names.
func configureGateways(cfg config.Config) push.Gateways {
	var gateways push.Gateways
	if cfg.FCM.IsOn() {
		gateways.FCM = fcm.New(cfg.FCM, &http.Client{Transport: direct.NewTransport()})
	}
	if cfg.APNs.IsOn() {
		// APNs takes only HTTP/2, so its transport offers nothing else.
		transport := direct.NewTransport()
		transport.Protocols = new(http.Protocols)
		transport.Protocols.SetHTTP2(true)
		gateways.APNs = apns.New(cfg.APNs, &http.Client{Transport: transport})
	}
	return gateways
}
