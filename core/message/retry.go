package message

import (
	"context"
	"errors"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
)

// Retry sends again the user's send that the message key names, one the network refused temporarily or whose hand-over
// was cut off, under the id it first went under and with its file (bridge's RetryViaOutbox), so the chat gets it once.
// Any other message, sent, still on its way or failed for good, is refused NOT_RETRYABLE with nothing changed. A key
// that names no message fails with store.ErrNoMessage.
func (s *Service) Retry(ctx context.Context, req *corev1.RetryRequest) (*corev1.RetryResponse, error) {
	st, err := s.loadStore()
	if err != nil {
		return nil, err
	}
	part, err := st.ReadMessagePart(ctx, req.GetMessageKey())
	if err != nil {
		return nil, err
	}
	matrix, err := s.loadMatrix()
	if err != nil {
		return nil, err
	}
	err = matrix.RetryViaOutbox(ctx, part.Rowid)
	if errors.Is(err, bridge.ErrRetryRefused) {
		return &corev1.RetryResponse{Outcome: &corev1.RetryResponse_Refused_{Refused: &corev1.RetryResponse_Refused{
			Reason: corev1.RetryRefusal_RETRY_REFUSAL_NOT_RETRYABLE}}}, nil
	} else if err != nil {
		return nil, err
	}
	return &corev1.RetryResponse{Outcome: &corev1.RetryResponse_Queued_{Queued: &corev1.RetryResponse_Queued{}}}, nil
}
