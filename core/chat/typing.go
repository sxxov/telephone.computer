package chat

import (
	"context"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// SetTyping tells the network of the chat its key names that the user is typing, or has stopped (bridge's SendUserTyping).
// It is never queued and writes nothing: typing the network cannot hear now, as while the account is disconnected, is
// dropped, and one it heard within the last few seconds is not said again. A key that names no chat fails with
// store.ErrNoChat.
func (s *Service) SetTyping(ctx context.Context, req *corev1.SetTypingRequest) (*corev1.SetTypingResponse, error) {
	st, err := s.loadStore()
	if err != nil {
		return nil, err
	}
	chat, err := st.FindChatID(ctx, req.GetChatKey())
	if err != nil {
		return nil, err
	}
	matrix, err := s.loadMatrix()
	if err != nil {
		return nil, err
	}
	if err := matrix.SendUserTyping(ctx, chat, req.GetTyping(), time.Now()); err != nil {
		return nil, err
	}
	return &corev1.SetTypingResponse{}, nil
}
