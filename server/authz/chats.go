package authz

import (
	"context"
	"database/sql"

	authzdb "telephone.computer/server/authz/internal/gen"
)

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

// TurnSelectAllChats turns the actor's Select All in g's Space on or off.
func TurnSelectAllChats(ctx context.Context, tx *sql.Tx, g Grant, on bool) (bool, error) {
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
