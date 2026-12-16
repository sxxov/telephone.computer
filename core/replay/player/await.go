package player

import (
	"context"

	"go.mau.fi/whatsmeow/types"
)

// AwaitCompanion waits until the companion that is to has logged in on a socket the player answers, as it does once
// linked and each time it connects, or until ctx ends, and returns that login. A replay serves a companion only once it
// has.
func (s *Server) AwaitCompanion(ctx context.Context, to types.JID) (Login, error) {
	var login Login
	err := s.await(ctx, func() bool {
		login.open = s.findLoginLocked(to)
		return login.open != nil
	})
	return login, err
}

// AwaitReceipt waits until a companion has sent a receipt for the message id, of any type, or until ctx ends: whatsmeow
// sends one for each message it has read off its socket and opened, so a replay that waits for it before serving the
// next line is paced by the protocol. When login's socket closes first, it returns ErrLoginClosed: a replay serves
// the message again on the companion's next login, as WhatsApp's server keeps a message until a device takes it.
func (s *Server) AwaitReceipt(ctx context.Context, login Login, id types.MessageID) error {
	closed := false
	err := s.await(ctx, func() bool {
		if s.receipted[id] {
			return true
		}
		_, open := s.sessions[login.open]
		closed = !open
		return closed
	})
	if err == nil && closed {
		return ErrLoginClosed
	}
	return err
}

// await waits until done, which it calls holding s.mu, reports true, or until ctx ends.
func (s *Server) await(ctx context.Context, done func() bool) error {
	for {
		s.mu.Lock()
		met, changed := done(), s.changed
		s.mu.Unlock()
		if met {
			return nil
		}
		select {
		case <-changed:
		case <-ctx.Done():
			return context.Cause(ctx)
		}
	}
}

// wakeAwaitsLocked wakes every await, which looks again; s.mu is held.
func (s *Server) wakeAwaitsLocked() {
	close(s.changed)
	s.changed = make(chan struct{})
}
