package spaces

import (
	"context"
	"database/sql"
	"errors"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/authz"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// Leave takes the caller out of the Space, with their assignments and the reply options that came from their chats,
// and answers once the bucket holds that. One who is no member changes nothing, and truncates control.db's WAL and
// waits as a retry does.
func (s *Service) Leave(ctx context.Context, req apiv1server.LeaveRequest) (*apiv1.LeaveResponse, error) {
	err := s.removeAccess(ctx, authz.Leave, authz.Resource{Space: req.SpaceId}, s.writeRevoke,
		func(_ *controldb.Queries, tx *sql.Tx, g authz.Grant) error {
			return dropMember(ctx, tx, g, session.ReadCaller(ctx).User)
		})
	if errors.Is(err, authz.ErrNotMember) {
		err = errors.Join(store.CheckpointScrubbed(ctx, s.control, s.logger), s.landed(ctx))
	}
	if err != nil {
		return nil, err
	}
	return &apiv1.LeaveResponse{}, nil
}

// RemoveMember takes the member out of the Space, with their assignments and the reply options that came from their
// chats, and answers once the bucket holds that.
func (s *Service) RemoveMember(ctx context.Context, req apiv1server.RemoveMemberRequest) (
	*apiv1.RemoveMemberResponse, error,
) {
	err := s.removeAccess(ctx, authz.RemoveMember, authz.Resource{Space: req.SpaceId, Member: req.UserId}, s.writeRevoke,
		func(_ *controldb.Queries, tx *sql.Tx, g authz.Grant) error {
			if g.Target() == apiv1.Role_ROLE_UNSPECIFIED {
				return nil
			}
			return dropMember(ctx, tx, g, req.UserId)
		})
	if err != nil {
		return nil, err
	}
	return &apiv1.RemoveMemberResponse{}, nil
}

// dropMember takes user out of g's Space, moving every member's state version first, so user's moves too, then deletes
// the Space's reply options that came from user's chats.
func dropMember(ctx context.Context, tx *sql.Tx, g authz.Grant, user string) error {
	if err := authz.BumpMembers(ctx, tx, g.Space(), g.At()); err != nil {
		return err
	}
	if _, err := authz.DropMember(ctx, tx, g, user); err != nil {
		return err
	}
	return revokeOptions(ctx, tx, g, user)
}

// SetRole gives the member the role.
func (s *Service) SetRole(ctx context.Context, req apiv1server.SetRoleRequest) (*apiv1.SetRoleResponse, error) {
	err := s.changeForMembers(ctx, authz.SetRole, authz.Resource{Space: req.SpaceId, Member: req.UserId},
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
	err := s.changeForMembers(ctx, authz.TransferOwnership, authz.Resource{Space: req.SpaceId, Member: req.UserId},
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

// Usage returns the Space's plan, its seats and how many members it has.
func (s *Service) Usage(ctx context.Context, req apiv1server.UsageRequest) (*apiv1.UsageResponse, error) {
	user := session.ReadCaller(ctx).User
	var res *apiv1.UsageResponse
	err := s.control.Read(ctx, func(tx *sql.Tx) error {
		g, err := authz.Check(ctx, tx, user, authz.SeeUsage, authz.Resource{Space: req.SpaceId})
		if err != nil {
			return err
		}
		plan, members, err := authz.ReadUsage(ctx, tx, g)
		res = &apiv1.UsageResponse{Plan: plan, Seats: uint32(plan.Seats()), Members: uint32(members)}
		return err
	})
	if err != nil {
		return nil, err
	}
	return res, nil
}
