package spaces

import (
	"context"
	"database/sql"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/authz"
	controldb "telephone.computer/server/store/control/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// PauseHistory pauses the Space's memory import.
func (s *Service) PauseHistory(ctx context.Context, req apiv1server.PauseHistoryRequest) (
	*apiv1.PauseHistoryResponse, error,
) {
	if err := s.setHistoryPaused(ctx, req.SpaceId, true); err != nil {
		return nil, err
	}
	return &apiv1.PauseHistoryResponse{}, nil
}

// ResumeHistory resumes the Space's memory import.
func (s *Service) ResumeHistory(ctx context.Context, req apiv1server.ResumeHistoryRequest) (
	*apiv1.ResumeHistoryResponse, error,
) {
	if err := s.setHistoryPaused(ctx, req.SpaceId, false); err != nil {
		return nil, err
	}
	return &apiv1.ResumeHistoryResponse{}, nil
}

func (s *Service) setHistoryPaused(ctx context.Context, space string, paused bool) error {
	return s.changeForMembers(ctx, authz.ManageHistory, authz.Resource{Space: space},
		func(q *controldb.Queries, _ *sql.Tx, g authz.Grant) (bool, error) {
			n, err := q.PauseHistory(ctx, controldb.PauseHistoryParams{ID: g.Space(), Paused: paused})
			return n > 0, err
		})
}

// ContinueHistory lets the Space's memory import go past the history share for the rest of the period.
func (s *Service) ContinueHistory(ctx context.Context, req apiv1server.ContinueHistoryRequest) (
	*apiv1.ContinueHistoryResponse, error,
) {
	err := s.changeForMembers(ctx, authz.ManageHistory, authz.Resource{Space: req.SpaceId},
		func(q *controldb.Queries, _ *sql.Tx, g authz.Grant) (bool, error) {
			return true, q.ContinueHistory(ctx, controldb.ContinueHistoryParams{ID: g.Space(), At: g.At().UnixMilli()})
		})
	if err != nil {
		return nil, err
	}
	return &apiv1.ContinueHistoryResponse{}, nil
}
