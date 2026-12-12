package message

import (
	"context"
	"errors"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
)

// errNotHeld is a reaction to a message its chat's network does not hold: a send it has not accepted yet, which it
// has no id to name, or a message deleted for everyone, which bridgev2 no longer keeps. The outbox could name neither.
var errNotHeld = errors.New("react: the message is not one its chat's network holds")

// React queues the user's reaction with req's emoji to the message its key names, which shows on the message at once and
// reaches the network when it can (bridge's ReactViaOutbox). A message the network does not hold fails with errNotHeld,
// and a key that names no message with store.ErrNoMessage, before the reaction is queued.
func (s *Service) React(ctx context.Context, req *corev1.ReactRequest) (*corev1.ReactResponse, error) {
	st, err := s.loadStore()
	if err != nil {
		return nil, err
	}
	part, err := st.ReadMessagePart(ctx, req.GetMessageKey())
	if err != nil {
		return nil, err
	}
	if !part.IsHeld() {
		return nil, errNotHeld
	}
	matrix, err := s.loadMatrix()
	if err != nil {
		return nil, err
	}
	if err := matrix.ReactViaOutbox(ctx, part.Chat, bridge.BuildOutboxPart(part), req.GetEmoji(), time.Now()); err != nil {
		return nil, err
	}
	return &corev1.ReactResponse{Outcome: &corev1.ReactResponse_Queued_{Queued: &corev1.ReactResponse_Queued{}}}, nil
}

// Unreact takes back the user's reaction with req's emoji to the message its key names, from whichever device they
// reacted, one still on its way included: it leaves the message at once (bridge's UnreactViaOutbox). A message the user
// has no such reaction to is left as it is, and nothing reaches the network: one its network does not hold has no
// reaction, and which reaction of the user's another has is found as it is handed over. A key that names no message
// fails with store.ErrNoMessage.
func (s *Service) Unreact(ctx context.Context, req *corev1.UnreactRequest) (*corev1.UnreactResponse, error) {
	st, err := s.loadStore()
	if err != nil {
		return nil, err
	}
	part, err := st.ReadMessagePart(ctx, req.GetMessageKey())
	if err != nil {
		return nil, err
	} else if !part.IsHeld() {
		return &corev1.UnreactResponse{}, nil
	}
	matrix, err := s.loadMatrix()
	if err != nil {
		return nil, err
	}
	if err := matrix.UnreactViaOutbox(ctx, part.Chat, bridge.BuildOutboxPart(part), req.GetEmoji(),
		time.Now()); err != nil {
		return nil, err
	}
	return &corev1.UnreactResponse{}, nil
}
