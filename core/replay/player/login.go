package player

import (
	"errors"

	"go.mau.fi/whatsmeow/types"
)

// ErrNoLogin is what serving a companion returns when it is not logged in on a socket the player answers: it has not
// logged in yet, or its socket closed.
var ErrNoLogin = errors.New("the linked companion has no active socket")

// ErrLoginClosed is what AwaitReceipt returns when the socket a login was on closed before the receipt came, and what a
// write to a socket that has closed fails as: whatever went out on it, the companion may never have read.
var ErrLoginClosed = errors.New("the companion's socket closed")

// Login is one login of a companion, which lasts as long as the socket it is on.
type Login struct {
	open *session
}

// findLoginLocked is a socket the companion that is to has logged in on and the player answers, or nil; s.mu is held.
func (s *Server) findLoginLocked(to types.JID) *session {
	for open := range s.sessions {
		if open.jid == to && !open.silent.Load() {
			return open
		}
	}
	return nil
}
