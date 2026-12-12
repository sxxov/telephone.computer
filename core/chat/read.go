package chat

import (
	"context"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
)

// MarkRead reads the chat its key names up to the row message_key names, on this phone at once, and has the chat's
// network told where it is read up to (bridge's ReadViaOutbox): at once while the account is connected, and at its
// next connection otherwise, the newest read of a chat being the one sent. A row the network does not hold yet, such as
// the user's own send, reads the chat to its end, and the network is told of the newest message the chat received. A
// key that names no chat fails with store.ErrNoChat, and one that names no message of that chat with
// store.ErrNoMessage.
func (s *Service) MarkRead(ctx context.Context, req *corev1.MarkReadRequest) (*corev1.MarkReadResponse, error) {
	st, err := s.loadStore()
	if err != nil {
		return nil, err
	}
	chat, err := st.FindChatID(ctx, req.GetChatKey())
	if err != nil {
		return nil, err
	}
	part, err := st.ReadMessagePart(ctx, req.GetMessageKey())
	if err != nil {
		return nil, err
	}
	if part.Chat != chat {
		return nil, store.ErrNoMessage
	}
	matrix, err := s.loadMatrix()
	if err != nil {
		return nil, err
	}
	if err := matrix.ReadViaOutbox(ctx, chat, part.Message, part.Part, time.Now()); err != nil {
		return nil, err
	}
	return &corev1.MarkReadResponse{}, nil
}
