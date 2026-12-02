// Package account serves AccountService: it links a chat app's account through its network's connector, as bridgev2's
// login processes run (RFC 5.3), one link run per login in progress. It reads the bridge Start opened through the
// function New is given, so it makes no lifecycle call, and its test hands it a bridge without Start.
package account

import (
	"log/slog"

	"maunium.net/go/mautrix/bridgev2"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// Service is AccountService over the bridge its loadBridge returns. Its methods are safe to call concurrently.
type Service struct {
	// UnimplementedAccountService fails each method whose machinery is not built yet with errors.ErrUnsupported, so an
	// app sees the gap at once; each method gains its own definition here when its machinery lands.
	corev1.UnimplementedAccountService
	// loadBridge returns the network's bridge, or the lifecycle's ErrNotStarted while there is none.
	loadBridge func() (*bridgev2.Bridge, error)
	log        *slog.Logger
	// runs is the link runs in progress, which StartLogin starts: in memory alone.
	runs linkRuns
}

// New makes the account service over the bridge loadBridge returns, which logs to log.
func New(loadBridge func() (*bridgev2.Bridge, error), log *slog.Logger) *Service {
	return &Service{loadBridge: loadBridge, log: log}
}

// Close ends every link run, keeping any account it linked, and waits until no connector runs a step, so the bridge can
// stop. The lifecycle's Close calls it under its turn.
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
