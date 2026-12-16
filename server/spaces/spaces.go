// Package spaces serves SpaceService over control.db (RFC §7.6). Each call is one write transaction: authz.Check
// decides it, the call makes its change, through authz's writes for membership and assignments, and the state version
// of everyone whose GetState shows the change moves to now: a change to a Space's membership, roles, name, invites or
// memory import moves every member's, and a change to the caller's own assignments theirs alone. A call that removes
// access (Unassign, turning Select All off, RevokeInvite, RevokeLink, DeclineJoinRequest, Leave, RemoveMember, Delete)
// answers only once the bucket holds a copy of control.db with the change (RFC §7.2), waiting outside the
// transaction; a retry changes nothing and waits again. Members read the memories of a chat through authz alone, so a
// removal holds from its commit on (SP-4). The calls among them that unshare a chat (Unassign, turning Select All off,
// Leave, RemoveMember, Delete) also delete, in the same transaction, the Space's reply options that came from it, ring
// every member's devices so their phones drop them, and truncate control.db's WAL before they answer (RFC §7.6).
package spaces

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"

	"connectrpc.com/connect"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/authz"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/store"
	"telephone.computer/server/store/control"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// ErrSelectAll is why Unassign refuses while the caller's Select All is on in the Space. Taking a chat out of Select
// All leaves the caller's other chats assigned one by one (RFC §7.6, C55), but the server knows only the chats devices
// registered (ChatService.RegisterChats), so it cannot list the caller's other chats in full, and the caller turns
// Select All off first.
var ErrSelectAll = errors.New("the caller's Select All shares every chat of theirs in that Space: turn it off, then " +
	"take chats out")

type Service struct {
	control *database.File
	// landed returns once the bucket holds a copy of control.db with every write committed before it
	// (replica.AwaitLanded), or refuses.
	landed        func(context.Context) error
	paymentBypass bool
	logger        *slog.Logger
}

// New returns the Service over control, which waits on landed before a call that removes access answers, logging to
// logger. With paymentBypass on, as only a dev or staging server may have it (config.Load), every Space is paid for
// from its creation, with no end.
func New(control *database.File, landed func(context.Context) error, paymentBypass bool, logger *slog.Logger,
) *Service {
	return &Service{control: control, landed: landed, paymentBypass: paymentBypass, logger: logger}
}

// changeForMembers runs change in one write transaction, as the caller, once Check grants them action on r; change
// reports whether it changed what every member of the Space sees, whose state versions then move to the grant's
// instant.
func (s *Service) changeForMembers(ctx context.Context, action authz.Action, r authz.Resource,
	change func(q *controldb.Queries, tx *sql.Tx, g authz.Grant) (bool, error),
) error {
	user := session.ReadCaller(ctx).User
	return s.control.Write(ctx, func(tx *sql.Tx) error {
		g, err := authz.Check(ctx, tx, user, action, r)
		if err != nil {
			return err
		}
		changed, err := change(controldb.New(tx), tx, g)
		if err != nil || !changed {
			return err
		}
		return authz.BumpMembers(ctx, tx, g.Space(), g.At())
	})
}

// removeAccess runs change as changeForMembers does, for a call that removes access, in one transaction of write:
// writeRevoke for a call that unshares a chat and so deletes reply options, control's Write for the others. It answers
// once the bucket holds the change, and a retry that changes nothing waits again. change bumps before it removes
// anyone, so they learn of it too.
func (s *Service) removeAccess(ctx context.Context, action authz.Action, r authz.Resource,
	write func(context.Context, func(*sql.Tx) error) error,
	change func(q *controldb.Queries, tx *sql.Tx, g authz.Grant) error,
) error {
	user := session.ReadCaller(ctx).User
	err := write(ctx, func(tx *sql.Tx) error {
		g, err := authz.Check(ctx, tx, user, action, r)
		if err != nil {
			return err
		}
		return change(controldb.New(tx), tx, g)
	})
	if err != nil {
		return err
	}
	return s.landed(ctx)
}

// Create makes the Space, with the caller as its owner and its first selection, or changes nothing when the caller
// made it already.
func (s *Service) Create(ctx context.Context, req apiv1server.SpaceServiceCreateRequest) (
	*apiv1.SpaceServiceCreateResponse, error,
) {
	err := s.changeForMembers(ctx, authz.Create, authz.Resource{Space: req.SpaceId},
		func(q *controldb.Queries, tx *sql.Tx, g authz.Grant) (bool, error) {
			if g.Role() == apiv1.Role_ROLE_OWNER {
				return false, nil
			}
			color := req.Color
			if color == apiv1.SpaceColor_SPACE_COLOR_UNSPECIFIED {
				color = apiv1.SpaceColor_SPACE_COLOR_BLUE
			}
			if err := q.AddSpace(ctx, controldb.AddSpaceParams{
				ID: req.SpaceId, Name: req.Name, Plan: req.Plan, Color: color, CreatedAt: g.At().UnixMilli(),
			}); err != nil {
				return false, err
			}
			user := session.ReadCaller(ctx).User
			if _, err := authz.AddMember(ctx, tx, g, user, apiv1.Role_ROLE_OWNER); err != nil {
				return false, err
			}
			if _, err := authz.AssignChats(ctx, tx, g, req.Chats.Keys); err != nil {
				return false, err
			}
			if req.SelectAll {
				if _, err := authz.TurnSelectAllChats(ctx, tx, g, true); err != nil {
					return false, err
				}
			}
			if s.paymentBypass {
				if err := q.GrantEntitlement(ctx, req.SpaceId); err != nil {
					return false, err
				}
			}
			return true, nil
		})
	if err != nil {
		return nil, err
	}
	return &apiv1.SpaceServiceCreateResponse{}, nil
}

// Update renames the Space, and recolours it when the request names a colour.
func (s *Service) Update(ctx context.Context, req apiv1server.SpaceServiceUpdateRequest) (
	*apiv1.SpaceServiceUpdateResponse, error,
) {
	err := s.changeForMembers(ctx, authz.Update, authz.Resource{Space: req.SpaceId},
		func(q *controldb.Queries, _ *sql.Tx, g authz.Grant) (bool, error) {
			renamed, err := q.RenameSpace(ctx, controldb.RenameSpaceParams{ID: g.Space(), Name: req.Name})
			if err != nil || req.Color == apiv1.SpaceColor_SPACE_COLOR_UNSPECIFIED {
				return renamed > 0, err
			}
			recoloured, err := q.RecolorSpace(ctx, controldb.RecolorSpaceParams{ID: g.Space(), Color: req.Color})
			return renamed+recoloured > 0, err
		})
	if err != nil {
		return nil, err
	}
	return &apiv1.SpaceServiceUpdateResponse{}, nil
}

// Assign assigns the request's chats of the caller's to the Space.
func (s *Service) Assign(ctx context.Context, req apiv1server.SpaceServiceAssignRequest) (
	*apiv1.SpaceServiceAssignResponse, error,
) {
	err := s.changeOwn(ctx, authz.Assign, req.SpaceId, s.control.Write, func(tx *sql.Tx, g authz.Grant) (bool, error) {
		return authz.AssignChats(ctx, tx, g, req.Chats.Keys)
	})
	if err != nil {
		return nil, err
	}
	return &apiv1.SpaceServiceAssignResponse{}, nil
}

// Unassign takes the request's chats of the caller's out of the Space, deleting the Space's reply options that came
// from them, and answers once the bucket holds the change.
func (s *Service) Unassign(ctx context.Context, req apiv1server.SpaceServiceUnassignRequest) (
	*apiv1.SpaceServiceUnassignResponse, error,
) {
	err := s.changeOwn(ctx, authz.Assign, req.SpaceId, s.writeRevoke, func(tx *sql.Tx, g authz.Grant) (bool, error) {
		if g.SelectAll() {
			return false, connect.NewError(connect.CodeFailedPrecondition, ErrSelectAll)
		}
		changed, err := authz.UnassignChats(ctx, tx, g, req.Chats.Keys)
		if err != nil || !changed {
			return changed, err
		}
		return true, revokeOptions(ctx, tx, g, session.ReadCaller(ctx).User)
	})
	if err == nil {
		err = s.landed(ctx)
	}
	if err != nil {
		return nil, err
	}
	return &apiv1.SpaceServiceUnassignResponse{}, nil
}

// SetSelectAll turns the caller's Select All in the Space on or off. Off deletes the Space's reply options that came
// from a chat of the caller's it no longer shares, and answers once the bucket holds the change.
func (s *Service) SetSelectAll(ctx context.Context, req apiv1server.SetSelectAllRequest) (
	*apiv1.SetSelectAllResponse, error,
) {
	write := s.control.Write
	if !req.On {
		write = s.writeRevoke
	}
	err := s.changeOwn(ctx, authz.SetSelectAll, req.SpaceId, write, func(tx *sql.Tx, g authz.Grant) (bool, error) {
		changed, err := authz.TurnSelectAllChats(ctx, tx, g, req.On)
		if err != nil || req.On || !changed {
			return changed, err
		}
		return true, revokeOptions(ctx, tx, g, session.ReadCaller(ctx).User)
	})
	if err == nil && !req.On {
		err = s.landed(ctx)
	}
	if err != nil {
		return nil, err
	}
	return &apiv1.SetSelectAllResponse{}, nil
}

// changeOwn runs change, a change to the caller's own assignments in space that action grants, in one transaction of
// write, moving the caller's state version alone when it changes anything: no other member's GetState shows it.
func (s *Service) changeOwn(ctx context.Context, action authz.Action, space string,
	write func(context.Context, func(*sql.Tx) error) error, change func(tx *sql.Tx, g authz.Grant) (bool, error),
) error {
	user := session.ReadCaller(ctx).User
	return write(ctx, func(tx *sql.Tx) error {
		g, err := authz.Check(ctx, tx, user, action, authz.Resource{Space: space})
		if err != nil {
			return err
		}
		changed, err := change(tx, g)
		if err != nil || !changed {
			return err
		}
		return control.BumpState(ctx, controldb.New(tx), user, g.At())
	})
}

// Delete deletes the Space, with its reply options, and answers once the bucket holds that. A Space gone already is
// refused as one the caller is no member of, once control.db's WAL is truncated and the bucket holds what removed it:
// a retry after a truncation or a wait that failed does both again.
func (s *Service) Delete(ctx context.Context, req apiv1server.SpaceServiceDeleteRequest) (
	*apiv1.SpaceServiceDeleteResponse, error,
) {
	err := s.removeAccess(ctx, authz.Delete, authz.Resource{Space: req.SpaceId}, s.writeRevoke,
		func(_ *controldb.Queries, tx *sql.Tx, g authz.Grant) error {
			if err := authz.BumpMembers(ctx, tx, g.Space(), g.At()); err != nil {
				return err
			}
			_, err := authz.DeleteSpace(ctx, tx, g)
			return err
		})
	if errors.Is(err, authz.ErrNotMember) {
		if waited := errors.Join(store.CheckpointScrubbed(ctx, s.control, s.logger), s.landed(ctx)); waited != nil {
			err = waited
		}
	}
	if err != nil {
		return nil, err
	}
	return &apiv1.SpaceServiceDeleteResponse{}, nil
}
