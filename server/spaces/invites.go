package spaces

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/authz"
	"telephone.computer/server/identity"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/store/control"
	controldb "telephone.computer/server/store/control/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// InviteLasts is how long an invite by email or a link works from when it is made or renewed (SP-5).
const InviteLasts = 14 * 24 * time.Hour

// Why a call names something that is not there. Each is NotFound.
var (
	ErrNoInvite = errors.New("that invite is not for the email the caller signed in with, or has expired or been " +
		"revoked: ask for a new one")
	ErrNoLink    = errors.New("that invite link has expired or been replaced: ask for a new one")
	ErrNoRequest = errors.New("that person has no request to join waiting: they ask through the invite link")
)

// Invite invites each address to the Space for InviteLasts, renewing an invite it has already. The invitee sees it
// in GetState once they sign in with the address. The email to each waits on the server's email account.
func (s *Service) Invite(ctx context.Context, req apiv1server.SpaceServiceInviteRequest) (
	*apiv1.SpaceServiceInviteResponse, error,
) {
	err := s.act(ctx, authz.Invite, authz.Resource{Space: req.SpaceId},
		func(q *controldb.Queries, _ *sql.Tx, g authz.Grant) (bool, error) {
			now := g.At()
			for _, address := range req.Emails {
				email := identity.EmailDigest(address)
				if err := q.Invite(ctx, controldb.InviteParams{
					ID: uuid.NewString(), SpaceID: g.Space(), Email: address, EmailDigest: email,
					InvitedAt: now.UnixMilli(), ExpiresAt: now.Add(InviteLasts).UnixMilli(),
				}); err != nil {
					return false, err
				}
				if err := bumpInvitee(ctx, q, email, now); err != nil {
					return false, err
				}
			}
			return true, nil
		})
	if err != nil {
		return nil, err
	}
	return &apiv1.SpaceServiceInviteResponse{}, nil
}

// RevokeInvite withdraws the invite, and answers once the bucket holds that.
func (s *Service) RevokeInvite(ctx context.Context, req apiv1server.RevokeInviteRequest) (
	*apiv1.RevokeInviteResponse, error,
) {
	err := s.removing(ctx, authz.ManageInvites, authz.Resource{Space: req.SpaceId},
		func(q *controldb.Queries, tx *sql.Tx, g authz.Grant) error {
			emails, err := q.RevokeInvite(ctx, controldb.RevokeInviteParams{ID: req.InviteId, SpaceID: g.Space()})
			if err != nil || len(emails) == 0 {
				return err
			}
			for _, email := range emails {
				if err := bumpInvitee(ctx, q, email, g.At()); err != nil {
					return err
				}
			}
			return authz.BumpMembers(ctx, tx, g.Space(), g.At())
		})
	if err != nil {
		return nil, err
	}
	return &apiv1.RevokeInviteResponse{}, nil
}

// CreateLink makes the Space's invite link for InviteLasts, replacing the one before, and answers its token, which the
// server keeps only as a digest (identity.InviteLink).
func (s *Service) CreateLink(ctx context.Context, req apiv1server.CreateLinkRequest) (*apiv1.CreateLinkResponse, error) {
	var res *apiv1.CreateLinkResponse
	err := s.act(ctx, authz.ManageInvites, authz.Resource{Space: req.SpaceId},
		func(q *controldb.Queries, _ *sql.Tx, g authz.Grant) (bool, error) {
			expires := time.UnixMilli(g.At().Add(InviteLasts).UnixMilli())
			link, token, err := identity.InviteLink(expires)
			if err != nil {
				return false, err
			}
			res = link
			return true, q.SetLink(ctx, controldb.SetLinkParams{
				SpaceID: g.Space(), Token: token, ExpiresAt: expires.UnixMilli(),
			})
		})
	if err != nil {
		return nil, err
	}
	return res, nil
}

// RevokeLink stops the Space's invite link working, and answers once the bucket holds that.
func (s *Service) RevokeLink(ctx context.Context, req apiv1server.RevokeLinkRequest) (*apiv1.RevokeLinkResponse, error) {
	err := s.removing(ctx, authz.ManageInvites, authz.Resource{Space: req.SpaceId},
		func(q *controldb.Queries, tx *sql.Tx, g authz.Grant) error {
			n, err := q.RevokeLink(ctx, g.Space())
			if err != nil || n == 0 {
				return err
			}
			return authz.BumpMembers(ctx, tx, g.Space(), g.At())
		})
	if err != nil {
		return nil, err
	}
	return &apiv1.RevokeLinkResponse{}, nil
}

// Join makes the caller a member of the Space of a live invite to the email they signed in with, while it has a free
// seat, taking the invite and any request of theirs to join.
func (s *Service) Join(ctx context.Context, req apiv1server.SpaceServiceJoinRequest) (
	*apiv1.SpaceServiceJoinResponse, error,
) {
	user := session.CallerOf(ctx).User
	err := s.control.Write(ctx, func(tx *sql.Tx) error {
		q := controldb.New(tx)
		space, err := q.LiveInvite(ctx, controldb.LiveInviteParams{
			ID: req.InviteId, UserID: user, Now: time.Now().UnixMilli(),
		})
		if errors.Is(err, sql.ErrNoRows) {
			return connect.NewError(connect.CodeNotFound, ErrNoInvite)
		}
		if err != nil {
			return err
		}
		g, err := authz.Check(ctx, tx, user, authz.Join, authz.Resource{Space: space})
		if err != nil {
			return err
		}
		return s.admit(ctx, q, tx, g, user)
	})
	if err != nil {
		return nil, err
	}
	return &apiv1.SpaceServiceJoinResponse{}, nil
}

// RequestToJoin asks to join the Space of a live invite link, and answers the Space.
func (s *Service) RequestToJoin(ctx context.Context, req apiv1server.SpaceServiceRequestToJoinRequest) (
	*apiv1.SpaceServiceRequestToJoinResponse, error,
) {
	user := session.CallerOf(ctx).User
	var res *apiv1.SpaceServiceRequestToJoinResponse
	err := s.control.Write(ctx, func(tx *sql.Tx) error {
		q := controldb.New(tx)
		link, err := q.LinkSpace(ctx, controldb.LinkSpaceParams{
			Token: identity.LinkDigest(req.Token), Now: time.Now().UnixMilli(),
		})
		if errors.Is(err, sql.ErrNoRows) {
			return connect.NewError(connect.CodeNotFound, ErrNoLink)
		}
		if err != nil {
			return err
		}
		res = &apiv1.SpaceServiceRequestToJoinResponse{SpaceId: link.ID, Name: link.Name}
		g, err := authz.Check(ctx, tx, user, authz.RequestToJoin, authz.Resource{Space: link.ID})
		if err != nil || g.Role() != apiv1.Role_ROLE_UNSPECIFIED {
			return err
		}
		n, err := q.AddJoinRequest(ctx, controldb.AddJoinRequestParams{
			SpaceID: link.ID, UserID: user, RequestedAt: g.At().UnixMilli(),
		})
		if err != nil || n == 0 {
			return err
		}
		return authz.BumpMembers(ctx, tx, g.Space(), g.At())
	})
	if err != nil {
		return nil, err
	}
	return res, nil
}

// AcceptJoinRequest makes the person who asked a member, while the Space has a free seat.
func (s *Service) AcceptJoinRequest(ctx context.Context, req apiv1server.AcceptJoinRequestRequest) (
	*apiv1.AcceptJoinRequestResponse, error,
) {
	user := session.CallerOf(ctx).User
	err := s.control.Write(ctx, func(tx *sql.Tx) error {
		r := authz.Resource{Space: req.SpaceId, Member: req.UserId}
		g, err := authz.Check(ctx, tx, user, authz.AcceptJoinRequest, r)
		if err != nil || g.Target() != apiv1.Role_ROLE_UNSPECIFIED {
			return err
		}
		q := controldb.New(tx)
		n, err := q.DropJoinRequest(ctx, controldb.DropJoinRequestParams{SpaceID: g.Space(), UserID: req.UserId})
		if err != nil {
			return err
		}
		if n == 0 {
			return connect.NewError(connect.CodeNotFound, ErrNoRequest)
		}
		return s.admit(ctx, q, tx, g, req.UserId)
	})
	if err != nil {
		return nil, err
	}
	return &apiv1.AcceptJoinRequestResponse{}, nil
}

// admit makes user a member of g's Space, taking their invites and requests there, unless they are one already.
func (s *Service) admit(ctx context.Context, q *controldb.Queries, tx *sql.Tx, g authz.Grant, user string) error {
	added, err := authz.AddMember(ctx, tx, g, user, apiv1.Role_ROLE_MEMBER)
	if err != nil || !added {
		return err
	}
	if _, err := q.DropJoinRequest(ctx, controldb.DropJoinRequestParams{SpaceID: g.Space(), UserID: user}); err != nil {
		return err
	}
	if err := q.TakeInvites(ctx, controldb.TakeInvitesParams{SpaceID: g.Space(), UserID: user}); err != nil {
		return err
	}
	return authz.BumpMembers(ctx, tx, g.Space(), g.At())
}

// DeclineJoinRequest drops the request, and answers once the bucket holds that.
func (s *Service) DeclineJoinRequest(ctx context.Context, req apiv1server.DeclineJoinRequestRequest) (
	*apiv1.DeclineJoinRequestResponse, error,
) {
	err := s.removing(ctx, authz.ManageInvites, authz.Resource{Space: req.SpaceId},
		func(q *controldb.Queries, tx *sql.Tx, g authz.Grant) error {
			n, err := q.DropJoinRequest(ctx, controldb.DropJoinRequestParams{SpaceID: g.Space(), UserID: req.UserId})
			if err != nil || n == 0 {
				return err
			}
			return authz.BumpMembers(ctx, tx, g.Space(), g.At())
		})
	if err != nil {
		return nil, err
	}
	return &apiv1.DeclineJoinRequestResponse{}, nil
}

// bumpInvitee moves the state version of whoever last signed in with the email whose digest is email to at, so an
// invite to them shows in, or goes from, their GetState.
func bumpInvitee(ctx context.Context, q *controldb.Queries, email string, at time.Time) error {
	users, err := q.UsersByEmail(ctx, email)
	if err != nil {
		return err
	}
	for _, user := range users {
		if err := control.BumpState(ctx, q, user, at); err != nil {
			return err
		}
	}
	return nil
}
