// Package push serves PushService: it registers the device's push with our server (proposal 0027). Given the app's
// gateway token, it proves the token, then gives each linked account an endpoint under a reference it mints at random,
// once per token. It reads core.sqlite and our server's client through the functions New is given, so it makes no
// lifecycle call, and its test hands it a store and a client without Start. The token stays in memory: core.sqlite
// keeps only each account's reference and the digest of the token its endpoint was given for.
package push

import (
	"context"
	"log/slog"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	coresync "telephone.computer/core/sync"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// Service is PushService over the store and the server client its loads return. Its methods are safe to call
// concurrently.
type Service struct {
	// UnimplementedPushService fails each method Service does not define with errors.ErrUnsupported, so an app sees
	// the gap at once.
	corev1.UnimplementedPushService
	// loadStore returns core.sqlite, or the lifecycle's ErrNotStarted before Start.
	loadStore func() (*store.Store, error)
	// loadSync returns the memory windows, which hold our server's client: the lifecycle's ErrNotStarted before Start,
	// and coresync.ErrNoServer in a core that names no server, the extension's among them.
	loadSync func() (*coresync.Sync, error)
	log      *slog.Logger
	// turn holds a token while a registration runs, so two never give one account two endpoints: each endpoint our
	// server gives replaces the account's one before. It is a channel, not a mutex, so a call can stop waiting, and a
	// synctest bubble sees the wait.
	turn chan struct{}
	// token is the gateway token the app set last, which turn guards; nil until SetPushToken. It is in memory alone:
	// the app sets it at every launch.
	token *gatewayToken
}

// gatewayToken is where a gateway delivers doorbells to the app.
type gatewayToken struct {
	gateway apiv1.PushGateway
	token   string
}

func New(loadStore func() (*store.Store, error), loadSync func() (*coresync.Sync, error), log *slog.Logger) *Service {
	return &Service{loadStore: loadStore, loadSync: loadSync, log: log, turn: make(chan struct{}, 1)}
}

// takeTurn waits for the turn until ctx ends.
func (s *Service) takeTurn(ctx context.Context) bool {
	select {
	case s.turn <- struct{}{}:
		return true
	case <-ctx.Done():
		return false
	}
}

func (s *Service) returnTurn() { <-s.turn }
