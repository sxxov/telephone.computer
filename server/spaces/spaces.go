// Package spaces serves SpaceService over control.db (RFC §7.6). Each call is one write transaction: authz.Check
// decides it, the call makes its change, and the caller's state version moves to now when the change shows in their
// GetState. A call that removes access, Unassign and turning Select All off, answers only once the bucket holds a copy
// of control.db with the change (RFC §7.2), waiting outside the transaction; a retry changes nothing and waits again.
// Members read the memories of a chat through authz alone, so a removal holds from its commit on (SP-4).
package spaces

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/authz"
	"telephone.computer/server/identity/session"
	controldb "telephone.computer/server/store/control/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/sqltx"
)

// ErrSelectAll is why Unassign refuses while the caller's Select All is on in the Space. Taking a chat out of Select
// All leaves the caller's other chats assigned one by one (RFC §7.6), and until the server knows the caller's chats it
// has none to list, so for now the caller turns Select All off first.
var ErrSelectAll = errors.New("the caller's Select All shares every chat of theirs in that Space: turn it off, then " +
	"take chats out")

// Service serves SpaceService.
type Service struct {
	control *sqltx.File
	// landed returns once the bucket holds a copy of control.db with every write committed before it
	// (replica.Landed), or refuses.
	landed func(context.Context) error
	// grantDev entitles at once a Space whose creator signed in through the dev provider: dev and staging servers'.
	grantDev bool
}

// New returns the Service over control, which waits on landed before a call that removes access answers. With
// grantDev, a dev or staging server's, a Space created by a dev sign-in is paid for from its creation, with no end.
func New(control *sqltx.File, landed func(context.Context) error, grantDev bool) *Service {
	return &Service{control: control, landed: landed, grantDev: grantDev}
}

// Create makes the Space, with the caller as its owner and its first selection, or changes nothing when the caller
// made it already.
func (s *Service) Create(ctx context.Context, req apiv1server.SpaceServiceCreateRequest) (
	*apiv1.SpaceServiceCreateResponse, error,
) {
	user := session.CallerOf(ctx).User
	err := s.control.Write(ctx, func(tx *sql.Tx) error {
		g, err := authz.Check(ctx, tx, user, authz.Create, authz.Resource{Space: req.SpaceId})
		if err != nil || g.Role == apiv1.Role_ROLE_OWNER {
			return err
		}
		now := time.Now()
		q := controldb.New(tx)
		if err := q.AddSpace(ctx, controldb.AddSpaceParams{
			ID: req.SpaceId, Name: req.Name, Plan: req.Plan, CreatedAt: now.UnixMilli(),
		}); err != nil {
			return err
		}
		if err := q.AddMember(ctx, controldb.AddMemberParams{
			SpaceID: req.SpaceId, UserID: user, Role: apiv1.Role_ROLE_OWNER, JoinedAt: now.UnixMilli(),
		}); err != nil {
			return err
		}
		if _, err := assign(ctx, q, req.SpaceId, user, req.Chats.Keys, now); err != nil {
			return err
		}
		if req.SelectAll {
			if _, err := q.SelectAllOn(ctx, controldb.SelectAllOnParams{
				SpaceID: req.SpaceId, UserID: user, Since: now.UnixMilli(),
			}); err != nil {
				return err
			}
		}
		if err := s.grant(ctx, q, req.SpaceId, user); err != nil {
			return err
		}
		return bump(ctx, q, user, now)
	})
	if err != nil {
		return nil, err
	}
	return &apiv1.SpaceServiceCreateResponse{}, nil
}

// grant entitles space, with no end, when grantDev is set and its creator user signed in through the dev provider.
func (s *Service) grant(ctx context.Context, q *controldb.Queries, space, user string) error {
	if !s.grantDev {
		return nil
	}
	provider, err := q.UserProvider(ctx, user)
	if err != nil || provider != apiv1.Provider_PROVIDER_DEV {
		return err
	}
	return q.GrantEntitlement(ctx, space)
}

// Assign assigns the request's chats of the caller's to the Space.
func (s *Service) Assign(ctx context.Context, req apiv1server.SpaceServiceAssignRequest) (
	*apiv1.SpaceServiceAssignResponse, error,
) {
	user := session.CallerOf(ctx).User
	err := s.control.Write(ctx, func(tx *sql.Tx) error {
		if _, err := authz.Check(ctx, tx, user, authz.Assign, authz.Resource{Space: req.SpaceId}); err != nil {
			return err
		}
		now := time.Now()
		q := controldb.New(tx)
		changed, err := assign(ctx, q, req.SpaceId, user, req.Chats.Keys, now)
		if err != nil || !changed {
			return err
		}
		return bump(ctx, q, user, now)
	})
	if err != nil {
		return nil, err
	}
	return &apiv1.SpaceServiceAssignResponse{}, nil
}

// Unassign takes the request's chats of the caller's out of the Space, and answers once the bucket holds the change.
func (s *Service) Unassign(ctx context.Context, req apiv1server.SpaceServiceUnassignRequest) (
	*apiv1.SpaceServiceUnassignResponse, error,
) {
	user := session.CallerOf(ctx).User
	err := s.control.Write(ctx, func(tx *sql.Tx) error {
		g, err := authz.Check(ctx, tx, user, authz.Assign, authz.Resource{Space: req.SpaceId})
		if err != nil {
			return err
		}
		if g.SelectAll {
			return connect.NewError(connect.CodeFailedPrecondition, ErrSelectAll)
		}
		q := controldb.New(tx)
		changed := false
		for _, chat := range req.Chats.Keys {
			n, err := q.UnassignChat(ctx, controldb.UnassignChatParams{SpaceID: req.SpaceId, OwnerID: user, ChatKey: chat})
			if err != nil {
				return err
			}
			changed = changed || n > 0
		}
		if !changed {
			return nil
		}
		return bump(ctx, q, user, time.Now())
	})
	if err == nil {
		err = s.landed(ctx)
	}
	if err != nil {
		return nil, err
	}
	return &apiv1.SpaceServiceUnassignResponse{}, nil
}

// SetSelectAll turns the caller's Select All in the Space on or off. Off answers once the bucket holds the change.
func (s *Service) SetSelectAll(ctx context.Context, req apiv1server.SetSelectAllRequest) (
	*apiv1.SetSelectAllResponse, error,
) {
	user := session.CallerOf(ctx).User
	err := s.control.Write(ctx, func(tx *sql.Tx) error {
		if _, err := authz.Check(ctx, tx, user, authz.SetSelectAll, authz.Resource{Space: req.SpaceId}); err != nil {
			return err
		}
		now := time.Now()
		q := controldb.New(tx)
		var n int64
		var err error
		if req.On {
			n, err = q.SelectAllOn(ctx, controldb.SelectAllOnParams{
				SpaceID: req.SpaceId, UserID: user, Since: now.UnixMilli(),
			})
		} else {
			n, err = q.SelectAllOff(ctx, controldb.SelectAllOffParams{SpaceID: req.SpaceId, UserID: user})
		}
		if err != nil || n == 0 {
			return err
		}
		return bump(ctx, q, user, now)
	})
	if err == nil && !req.On {
		err = s.landed(ctx)
	}
	if err != nil {
		return nil, err
	}
	return &apiv1.SetSelectAllResponse{}, nil
}

// assign assigns chats of owner's to space at now, reporting whether any was not assigned before.
func assign(ctx context.Context, q *controldb.Queries, space, owner string, chats []string, now time.Time) (
	changed bool, err error,
) {
	for _, chat := range chats {
		n, err := q.AssignChat(ctx, controldb.AssignChatParams{
			SpaceID: space, OwnerID: owner, ChatKey: chat, AssignedAt: now.UnixMilli(),
		})
		if err != nil {
			return false, err
		}
		changed = changed || n > 0
	}
	return changed, nil
}

// bump moves user's state version to now, in the transaction that changed what GetState answers them.
func bump(ctx context.Context, q *controldb.Queries, user string, now time.Time) error {
	return q.BumpStateVersion(ctx, controldb.BumpStateVersionParams{UserID: user, Now: now.UnixMicro()})
}
