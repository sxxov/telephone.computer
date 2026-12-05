package chat

import (
	"context"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// ObserveDraft sends the chat's draft from core.sqlite, then its changes as writes commit, until ctx ends: one row,
// empty while there is no draft, and none once the chat is gone. A send empties it in the write that makes its row.
func (s *Service) ObserveDraft(ctx context.Context, req *corev1.ObserveDraftRequest,
	send func(*corev1.ObserveDraftResponse) error,
) error {
	st, err := s.loadStore()
	if err != nil {
		return err
	}
	return st.ObserveDraft(ctx, req, send)
}

// SetDraft keeps the chat's draft in core.sqlite and nowhere else, or removes it when it holds nothing, and answers
// Stale when a write of a later revision stands. A key that names no chat fails with store.ErrNoChat.
func (s *Service) SetDraft(ctx context.Context, req *corev1.SetDraftRequest) (*corev1.SetDraftResponse, error) {
	st, err := s.loadStore()
	if err != nil {
		return nil, err
	}
	kept, err := st.SetDraft(ctx, req)
	switch {
	case err != nil:
		return nil, err
	case !kept:
		return &corev1.SetDraftResponse{Outcome: &corev1.SetDraftResponse_Stale_{Stale: &corev1.SetDraftResponse_Stale{}}},
			nil
	}
	return &corev1.SetDraftResponse{Outcome: &corev1.SetDraftResponse_Kept_{Kept: &corev1.SetDraftResponse_Kept{}}}, nil
}
