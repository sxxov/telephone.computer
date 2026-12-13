package authz

import (
	"context"
	"database/sql"
	"time"

	authzdb "telephone.computer/server/authz/internal/gen"
	"telephone.computer/server/push"
	"telephone.computer/server/store/control"
	controldb "telephone.computer/server/store/control/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// AddMember makes user a member of g's Space with role, unless they are one already.
func AddMember(ctx context.Context, tx *sql.Tx, g Grant, user string, role apiv1.Role) (bool, error) {
	n, err := authzdb.New(tx).AddMember(ctx, authzdb.AddMemberParams{
		SpaceID: g.d.space, UserID: user, Role: role, JoinedAt: g.d.at.UnixMilli(),
	})
	return n > 0, err
}

// DropMember takes user out of g's Space, with every chat they assigned to it.
func DropMember(ctx context.Context, tx *sql.Tx, g Grant, user string) (bool, error) {
	n, err := authzdb.New(tx).RemoveMember(ctx, authzdb.RemoveMemberParams{SpaceID: g.d.space, UserID: user})
	return n > 0, err
}

// SetMemberRole gives user, a member of g's Space, role.
func SetMemberRole(ctx context.Context, tx *sql.Tx, g Grant, user string, role apiv1.Role) (bool, error) {
	n, err := authzdb.New(tx).SetRole(ctx, authzdb.SetRoleParams{SpaceID: g.d.space, UserID: user, Role: role})
	return n > 0, err
}

// BumpMembers moves the state version of every member of space to at, in the transaction that changed what GetState
// shows them all: an admitted action's, with its Grant's Space and instant, or billing's, as a store changes how long
// the Space is paid for. A change that removes a member bumps before it, so they learn of it too. It decides
// nothing.
func BumpMembers(ctx context.Context, tx *sql.Tx, space string, at time.Time) error {
	members, err := authzdb.New(tx).ListMemberIDs(ctx, space)
	if err != nil {
		return err
	}
	q := controldb.New(tx)
	for _, user := range members {
		if err := control.BumpState(ctx, q, user, at); err != nil {
			return err
		}
	}
	return nil
}

// RingMembers rings each registered device of every member of space for the server's changes, in the transaction that
// took from them what they hold beyond GetState: a Space's reply options, deleted with a revocation or a delete of what
// they cite, which a phone drops once it asks again (RFC §7.6, §7.8). It moves no state version, since GetState shows
// nothing new. It decides nothing.
func RingMembers(ctx context.Context, tx *sql.Tx, space string, at time.Time) error {
	members, err := authzdb.New(tx).ListMemberIDs(ctx, space)
	if err != nil {
		return err
	}
	q := controldb.New(tx)
	for _, user := range members {
		if err := push.RingUser(ctx, q, user, at); err != nil {
			return err
		}
	}
	return nil
}
