package authz

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"connectrpc.com/connect"

	authzdb "telephone.computer/server/authz/internal/gen"
	"telephone.computer/server/store/control"
	controldb "telephone.computer/server/store/control/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// The writes to space_members and space_assignments. Each acts in its Grant's Space, at its Grant's instant, and
// reports whether it changed anything; the caller chose the action Check granted, and calls the writes that action
// makes.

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

// AssignChats assigns chats of the actor's to g's Space, each not assigned there already.
func AssignChats(ctx context.Context, tx *sql.Tx, g Grant, chats []string) (bool, error) {
	q, space := authzdb.New(tx), g.d.space
	changed := false
	for _, chat := range chats {
		n, err := q.AssignChat(ctx, authzdb.AssignChatParams{
			SpaceID: space, OwnerID: g.d.actor, ChatKey: chat, AssignedAt: g.d.at.UnixMilli(),
		})
		if err != nil {
			return false, err
		}
		changed = changed || n > 0
	}
	return changed, nil
}

// UnassignChats takes chats of the actor's out of g's Space.
func UnassignChats(ctx context.Context, tx *sql.Tx, g Grant, chats []string) (bool, error) {
	q, space := authzdb.New(tx), g.d.space
	changed := false
	for _, chat := range chats {
		n, err := q.UnassignChat(ctx, authzdb.UnassignChatParams{SpaceID: space, OwnerID: g.d.actor, ChatKey: chat})
		if err != nil {
			return false, err
		}
		changed = changed || n > 0
	}
	return changed, nil
}

// TurnSelectAll turns the actor's Select All in g's Space on or off.
func TurnSelectAll(ctx context.Context, tx *sql.Tx, g Grant, on bool) (bool, error) {
	q, space := authzdb.New(tx), g.d.space
	var (
		n   int64
		err error
	)
	if on {
		n, err = q.SelectAllOn(ctx, authzdb.SelectAllOnParams{SpaceID: space, UserID: g.d.actor, Since: g.d.at.UnixMilli()})
	} else {
		n, err = q.SelectAllOff(ctx, authzdb.SelectAllOffParams{SpaceID: space, UserID: g.d.actor})
	}
	return n > 0, err
}

// BumpMembers moves the state version of every member of space to at, in the transaction that changed what GetState
// shows them all: an admitted action's, with its Grant's Space and instant, or billing's, as a store changes how long
// the Space is paid for. A change that removes a member bumps before it, so they learn of it too. It decides
// nothing.
func BumpMembers(ctx context.Context, tx *sql.Tx, space string, at time.Time) error {
	members, err := authzdb.New(tx).MemberIDs(ctx, space)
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

// ErrOwner refuses deleting the account of a Space's owner (C126, ID-5): its members would be left with no owner, and
// its store subscription with no one who can cancel it.
var ErrOwner = errors.New("you own a Space: transfer it to another member, or delete it, before deleting your account")

// Depart deletes user's account through tx, the deletion's transaction, by calling leave, which removes their
// memberships through the cascade: it refuses first, FailedPrecondition wrapping ErrOwner, while they own a Space, and
// after leave moves the state of the members left in every Space they were in, at, so the others learn they left and
// no doorbell rings a device the deletion removed. It is the account's own act, so it takes no Grant.
func Depart(ctx context.Context, tx *sql.Tx, user string, at time.Time, leave func() error) error {
	spaces, err := authzdb.New(tx).UserSpaces(ctx, user)
	if err != nil {
		return err
	}
	for _, s := range spaces {
		if s.Role == apiv1.Role_ROLE_OWNER {
			return connect.NewError(connect.CodeFailedPrecondition, ErrOwner)
		}
	}
	if err := leave(); err != nil {
		return err
	}
	for _, s := range spaces {
		if err := BumpMembers(ctx, tx, s.ID, at); err != nil {
			return err
		}
	}
	return nil
}

// DeleteSpace deletes g's Space, and with it its members, assignments, invites, link, requests and entitlement.
func DeleteSpace(ctx context.Context, tx *sql.Tx, g Grant) (bool, error) {
	n, err := authzdb.New(tx).DeleteSpace(ctx, g.d.space)
	return n > 0, err
}

// Seated is the plan of g's Space and how many members it has, as SeeUsage shows them: a read of space_members, which
// only this package makes.
func Seated(ctx context.Context, tx *sql.Tx, g Grant) (apiv1.Plan, int64, error) {
	s, err := authzdb.New(tx).SpaceSeats(ctx, g.d.space)
	return s.Plan, s.Members, err
}
