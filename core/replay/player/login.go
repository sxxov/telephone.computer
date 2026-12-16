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
// While the network is away there is none: a socket SetOffline closes stays listed until its read fails, and a line
// served on it would be lost. Nor is a socket a write found closed: a line served on it again would advance its ratchet,
// and keep another blob, for a companion that reads neither.
func (s *Server) findLoginLocked(to types.JID) *session {
	if s.offline {
		return nil
	}
	for open := range s.sessions {
		if open.jid == to && !open.silent.Load() && s.isLoginOpenLocked(Login{open}) {
			return open
		}
	}
	return nil
}

// isLoginOpenLocked reports whether login's socket is still listed, logged in, has not been closed by the player and
// has had no write find it closed; s.mu is held. A socket is listed from its accept, but has its transport only once
// its companion has logged in: a device still pairing has none.
func (s *Server) isLoginOpenLocked(login Login) bool {
	_, listed := s.sessions[login.open]
	return listed && login.open.transport != nil && !login.open.closed && !login.open.transport.lost.Load()
}
