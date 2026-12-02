package spaces

import (
	"context"
	"database/sql"
	"errors"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/authz"
	"telephone.computer/server/identity/session"
	controldb "telephone.computer/server/store/control/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// Leave takes the caller out of the Space, with their assignments, and answers once the bucket holds that. One who
// is no member changes nothing, and waits as a retry does.
func (s *Service) Leave(ctx context.Context, req apiv1server.LeaveRequest) (*apiv1.LeaveResponse, error) {
	err := s.runRemoval(ctx, authz.Leave, authz.Resource{Space: req.SpaceId},
		func(_ *controldb.Queries, tx *sql.Tx, g authz.Grant) error {
			return drop(ctx, tx, g, session.ReadCaller(ctx).User)
		})
	if errors.Is(err, authz.ErrNotMember) {
		err = s.landed(ctx)
	}
	if err != nil {
		return nil, err
	}
	return &apiv1.LeaveResponse{}, nil
}

// RemoveMember takes the member out of the Space, with their assignments, and answers once the bucket holds that.
func (s *Service) RemoveMember(ctx context.Context, req apiv1server.RemoveMemberRequest) (
	*apiv1.RemoveMemberResponse, error,
) {
	err := s.runRemoval(ctx, authz.RemoveMember, authz.Resource{Space: req.SpaceId, Member: req.UserId},
		func(_ *controldb.Queries, tx *sql.Tx, g authz.Grant) error {
			if g.Target() == apiv1.Role_ROLE_UNSPECIFIED {
				return nil
			}
			return drop(ctx, tx, g, req.UserId)
		})
	if err != nil {
		return nil, err
	}
	return &apiv1.RemoveMemberResponse{}, nil
}

// drop takes user out of g's Space, moving every member's state version first, so user's moves too.
func drop(ctx context.Context, tx *sql.Tx, g authz.Grant, user string) error {
	if err := authz.BumpMembers(ctx, tx, g.Space(), g.At()); err != nil {
		return err
	}
	_, err := authz.DropMember(ctx, tx, g, user)
	return err
}

// SetRole gives the member the role.
func (s *Service) SetRole(ctx context.Context, req apiv1server.SetRoleRequest) (*apiv1.SetRoleResponse, error) {
	err := s.act(ctx, authz.SetRole, authz.Resource{Space: req.SpaceId, Member: req.UserId},
		func(_ *controldb.Queries, tx *sql.Tx, g authz.Grant) (bool, error) {
			return authz.SetMemberRole(ctx, tx, g, req.UserId, req.Role)
		})
	if err != nil {
		return nil, err
	}
	return &apiv1.SetRoleResponse{}, nil
}

// TransferOwnership makes the member the Space's owner, and the caller an admin.
func (s *Service) TransferOwnership(ctx context.Context, req apiv1server.TransferOwnershipRequest) (
	*apiv1.TransferOwnershipResponse, error,
) {
	err := s.act(ctx, authz.TransferOwnership, authz.Resource{Space: req.SpaceId, Member: req.UserId},
		func(_ *controldb.Queries, tx *sql.Tx, g authz.Grant) (bool, error) {
			if g.Target() == apiv1.Role_ROLE_OWNER { // the caller named themselves
				return false, nil
			}
			if _, err := authz.SetMemberRole(ctx, tx, g, req.UserId, apiv1.Role_ROLE_OWNER); err != nil {
				return false, err
			}
			return authz.SetMemberRole(ctx, tx, g, session.ReadCaller(ctx).User, apiv1.Role_ROLE_ADMIN)
		})
	if err != nil {
		return nil, err
	}
	return &apiv1.TransferOwnershipResponse{}, nil
}

// Delete deletes the Space, and answers once the bucket holds that. A Space gone already is refused as one the caller
// is no member of, once the bucket holds what removed it: a retry after a wait that failed waits again.
func (s *Service) Delete(ctx context.Context, req apiv1server.SpaceServiceDeleteRequest) (
	*apiv1.SpaceServiceDeleteResponse, error,
) {
	err := s.runRemoval(ctx, authz.Delete, authz.Resource{Space: req.SpaceId},
		func(_ *controldb.Queries, tx *sql.Tx, g authz.Grant) error {
			if err := authz.BumpMembers(ctx, tx, g.Space(), g.At()); err != nil {
				return err
			}
			_, err := authz.DeleteSpace(ctx, tx, g)
			return err
		})
	if errors.Is(err, authz.ErrNotMember) {
		if waited := s.landed(ctx); waited != nil {
			err = waited
		}
	}
	if err != nil {
		return nil, err
	}
	return &apiv1.SpaceServiceDeleteResponse{}, nil
}

// Usage returns the Space's plan, its seats and how many members it has.
func (s *Service) Usage(ctx context.Context, req apiv1server.UsageRequest) (*apiv1.UsageResponse, error) {
	user := session.ReadCaller(ctx).User
	var res *apiv1.UsageResponse
	err := s.control.Read(ctx, func(tx *sql.Tx) error {
		g, err := authz.Check(ctx, tx, user, authz.SeeUsage, authz.Resource{Space: req.SpaceId})
		if err != nil {
			return err
		}
		plan, members, err := authz.CountSeated(ctx, tx, g)
		res = &apiv1.UsageResponse{Plan: plan, Seats: uint32(authz.CountSeats(plan)), Members: uint32(members)}
		return err
	})
	if err != nil {
		return nil, err
	}
	return res, nil
}

// PauseHistory pauses the Space's memory import.
func (s *Service) PauseHistory(ctx context.Context, req apiv1server.PauseHistoryRequest) (
	*apiv1.PauseHistoryResponse, error,
) {
	if err := s.pause(ctx, req.SpaceId, true); err != nil {
		return nil, err
	}
	return &apiv1.PauseHistoryResponse{}, nil
}

// ResumeHistory resumes the Space's memory import.
func (s *Service) ResumeHistory(ctx context.Context, req apiv1server.ResumeHistoryRequest) (
	*apiv1.ResumeHistoryResponse, error,
) {
	if err := s.pause(ctx, req.SpaceId, false); err != nil {
		return nil, err
	}
	return &apiv1.ResumeHistoryResponse{}, nil
}

// pause pauses or resumes space's memory import.
func (s *Service) pause(ctx context.Context, space string, paused bool) error {
	return s.act(ctx, authz.ManageHistory, authz.Resource{Space: space},
		func(q *controldb.Queries, _ *sql.Tx, g authz.Grant) (bool, error) {
			n, err := q.PauseHistory(ctx, controldb.PauseHistoryParams{ID: g.Space(), Paused: paused})
			return n > 0, err
		})
}

// ContinueHistory lets the Space's memory import go past the history share for the rest of the period.
func (s *Service) ContinueHistory(ctx context.Context, req apiv1server.ContinueHistoryRequest) (
	*apiv1.ContinueHistoryResponse, error,
) {
	err := s.act(ctx, authz.ManageHistory, authz.Resource{Space: req.SpaceId},
		func(q *controldb.Queries, _ *sql.Tx, g authz.Grant) (bool, error) {
			return true, q.ContinueHistory(ctx, controldb.ContinueHistoryParams{ID: g.Space(), At: g.At().UnixMilli()})
		})
	if err != nil {
		return nil, err
	}
	return &apiv1.ContinueHistoryResponse{}, nil
}
