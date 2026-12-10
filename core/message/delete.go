package message

import (
	"context"
	"errors"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
)

// Delete deletes the message its key names. A delete for me erases it on this phone at once and sends nothing
// (bridge's DeleteForMe), the user's message or a contact's, and is refused while the outbox still holds the send. A
// delete for everyone is refused until the outbox can send one. A key that names no message fails with
// store.ErrNoMessage.
func (s *Service) Delete(ctx context.Context, req *corev1.DeleteRequest) (*corev1.DeleteResponse, error) {
	st, err := s.loadStore()
	if err != nil {
		return nil, err
	}
	part, err := st.ReadMessagePart(ctx, req.GetMessageKey())
	if err != nil {
		return nil, err
	}
	allowed := !req.GetForEveryone()
	if allowed {
		matrix, err := s.loadMatrix()
		if err != nil {
			return nil, err
		}
		err = matrix.DeleteForMe(ctx, part)
		allowed = !errors.Is(err, bridge.ErrDeleteWhileSending)
		if allowed && err != nil {
			return nil, err
		}
	}
	if !allowed {
		return &corev1.DeleteResponse{Outcome: &corev1.DeleteResponse_Refused_{Refused: &corev1.DeleteResponse_Refused{
			Reason: corev1.DeleteRefusal_DELETE_REFUSAL_NOT_ALLOWED}}}, nil
	}
	return &corev1.DeleteResponse{Outcome: &corev1.DeleteResponse_Queued_{Queued: &corev1.DeleteResponse_Queued{}}}, nil
}
