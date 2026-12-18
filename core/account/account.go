// Package account serves AccountService: it links a chat app's account through its network's connector, as bridgev2's
// login processes run (RFC 5.3), one link run per link in progress, and unlinks one through bridgev2's logout. It reads
// the bridge and core.sqlite Start opened through the functions New is given, so it makes no lifecycle call, and its
// test hands it a bridge and a store without Start.
package account

import (
	"context"
	"database/sql"
	"log/slog"
	"sync"

	"maunium.net/go/mautrix/bridgev2"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
)

// Service is AccountService over the bridge its loadBridge returns. Its methods are safe to call concurrently.
type Service struct {
	// UnimplementedAccountService fails each method Service does not define with errors.ErrUnsupported, so an app sees
	// the gap at once.
	corev1.UnimplementedAccountService
	// loadBridge returns the network's bridge and its file, or the lifecycle's ErrNotStarted while there is none.
	loadBridge func() (*bridgev2.Bridge, *sql.DB, error)
	// loadStore returns core.sqlite, or the lifecycle's ErrNotStarted before Start.
	loadStore func() (*store.Store, error)
	// listNetworkNames names each network the core runs, by its id.
	listNetworkNames func() map[string]string
	// restartBridge stops the bridge, after ending every link in progress through closeLinks, and opens it again; with
	// drop, over an empty network file (the lifecycle's RestartBridge).
	restartBridge func(ctx context.Context, closeLinks func(), drop bool) error
	log           *slog.Logger
	// runs is the link runs in progress, which StartLink starts: in memory alone.
	runs linkRuns
	// unlinkMu prevents a retry from cleaning up portals while the first logout is still deleting them.
	unlinkMu sync.Mutex
	// unlinks holds a token while an Unlink runs, from its load of the bridge to the restart that drops the network's
	// file, so a second loads the bridge the first reopened. Link runs never take it, so a restart, which waits for
	// them, never waits on it. It is a channel, not a mutex, so a synctest bubble sees the wait.
	unlinks chan struct{}
}

func New(loadBridge func() (*bridgev2.Bridge, *sql.DB, error), loadStore func() (*store.Store, error),
	listNetworkNames func() map[string]string,
	restartBridge func(ctx context.Context, closeLinks func(), drop bool) error, log *slog.Logger,
) *Service {
	return &Service{loadBridge: loadBridge, loadStore: loadStore, listNetworkNames: listNetworkNames,
		restartBridge: restartBridge, log: log, unlinks: make(chan struct{}, 1)}
}

// Close ends every link run, keeping any account it linked, and waits until no connector runs a step, so the bridge can
// stop. The lifecycle's Close and RestartBridge call it under their turn.
func (s *Service) Close() {
	s.runs.mu.Lock()
	all := s.runs.byKey
	s.runs.byKey, s.runs.byFlow = nil, nil
	s.runs.mu.Unlock()
	for _, r := range all {
		r.end(false)
	}
	s.runs.running.Wait()
}
