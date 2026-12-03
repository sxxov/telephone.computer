package message

import (
	"context"
	"errors"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/store"
)

// errNotHeld is a reaction to a message its chat's network does not hold: a send it has not accepted yet, which it
// has no id to name, or a message deleted for everyone, which bridgev2 no longer keeps. The outbox could name neither.
var errNotHeld = errors.New("react: the message is not one its chat's network holds")

// React queues the user's reaction with req's emoji to the message its key names, which shows on the message once the
// network has it (bridge's ReactViaOutbox). A message the network does not hold fails with errNotHeld, and a key that
// names no message with store.ErrNoMessage, before the reaction reaches the network.
func (s *Service) React(ctx context.Context, req *corev1.ReactRequest) (*corev1.ReactResponse, error) {
	st, err := s.loadStore()
	if err != nil {
		return nil, err
	}
	part, err := st.ReadMessagePart(ctx, req.GetMessageKey())
	if err != nil {
		return nil, err
	}
	if part.Message == "" || part.Deleted {
		return nil, errNotHeld
	}
	matrix, err := s.loadMatrix()
	if err != nil {
		return nil, err
	}
	if err := matrix.ReactViaOutbox(ctx, part.Chat, formatOutboxPart(part), req.GetEmoji(), time.Now()); err != nil {
		return nil, err
	}
	return &corev1.ReactResponse{Outcome: &corev1.ReactResponse_Queued_{Queued: &corev1.ReactResponse_Queued{}}}, nil
}

// Unreact takes back the user's reaction with req's emoji to the message its key names, from whichever device they
// reacted (bridge's UnreactViaOutbox). A message the user has no such reaction to is left as it is, and nothing reaches
// the network. A key that names no message fails with store.ErrNoMessage.
func (s *Service) Unreact(ctx context.Context, req *corev1.UnreactRequest) (*corev1.UnreactResponse, error) {
	st, err := s.loadStore()
	if err != nil {
		return nil, err
	}
	part, err := st.ReadMessagePart(ctx, req.GetMessageKey())
	if err != nil {
		return nil, err
	}
	reaction, found, err := st.FindOwnReaction(ctx, part, req.GetEmoji())
	if err != nil {
		return nil, err
	} else if !found {
		return &corev1.UnreactResponse{}, nil
	}
	matrix, err := s.loadMatrix()
	if err != nil {
		return nil, err
	}
	err = matrix.UnreactViaOutbox(ctx, part.Chat, bridge.OutboxReaction{To: formatOutboxPart(part),
		Sender: reaction.Sender, EmojiID: reaction.EmojiID}, time.Now())
	if err != nil {
		return nil, err
	}
	return &corev1.UnreactResponse{}, nil
}

// formatOutboxPart returns the message part as the outbox names one.
func formatOutboxPart(part store.MessagePart) bridge.OutboxPart {
	return bridge.OutboxPart{Message: part.Message, Part: part.Part}
}
