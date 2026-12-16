package player

import (
	"context"

	"go.mau.fi/whatsmeow/types"
)

// AwaitCompanion waits until the companion that is to has logged in on a socket, as it does once linked and each time
// it connects, or until ctx ends. A replay serves a companion only once it has.
func (s *Server) AwaitCompanion(ctx context.Context, to types.JID) error {
	return s.await(ctx, func() bool {
		for open := range s.sessions {
			if open.jid == to {
				return true
			}
		}
		return false
	})
}

// AwaitReceipt waits until a companion has sent a receipt for the message id, of any type, or until ctx ends: whatsmeow
// sends one for each message it has read off its socket and opened, so a replay that waits for it before serving the
// next line is paced by the protocol.
func (s *Server) AwaitReceipt(ctx context.Context, id types.MessageID) error {
	return s.await(ctx, func() bool { return s.receipted[id] })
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
