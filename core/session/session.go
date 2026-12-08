// Package session serves SessionService: the device's sign-in with an identity provider, and its session with our
// server. The core makes each attempt's nonce and gives the app only its digest, sends our server the provider's ID
// token with that nonce, and keeps the session token beside its provider in the host's keychain (core/sync's
// StartSession), so no app code holds the nonce, the session token or the server's address. It reads the memory
// windows Start made through the function New is given, so it makes no lifecycle call.
package session

import (
	"log/slog"
	"sync"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coresync "telephone.computer/core/sync"
)

// Service is SessionService over the memory windows its loadSync returns. Its methods are safe to call concurrently.
type Service struct {
	// UnimplementedSessionService fails each method Service does not define with errors.ErrUnsupported, so an app sees
	// the gap at once.
	corev1.UnimplementedSessionService
	// loadSync returns the memory windows, which hold the session and our server's client: the lifecycle's
	// ErrNotStarted before Start, and coresync.ErrNoServer in a core that names no server.
	loadSync func() (*coresync.Sync, error)
	// loadDevKey returns the local dev server's sign-in key Start held, "" for none: what a dev attempt signs with.
	loadDevKey func() string
	log        *slog.Logger

	mu sync.Mutex
	// attempt is the sign-in in progress, from its BeginSignIn until the FinishSignIn that ends it or the next
	// BeginSignIn; nil for none. It is in memory alone, so its nonce never outlives the process.
	attempt *attempt
}

func New(loadSync func() (*coresync.Sync, error), loadDevKey func() string, log *slog.Logger) *Service {
	return &Service{loadSync: loadSync, loadDevKey: loadDevKey, log: log}
}

// attempt is one sign-in in progress: the provider it signs in with, and the nonce whose digest that provider embeds
// in its ID token.
type attempt struct {
	provider corev1.SignInProvider
	nonce    string
}

// takeAttempt ends the attempt in progress and returns it, nil for none.
func (s *Service) takeAttempt() *attempt {
	s.mu.Lock()
	defer s.mu.Unlock()
	taken := s.attempt
	s.attempt = nil
	return taken
}
