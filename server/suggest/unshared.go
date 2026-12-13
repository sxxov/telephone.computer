package suggest

import (
	"context"
	"database/sql"
	"slices"
	"time"

	"telephone.computer/server/authz"
	suggestdb "telephone.computer/server/suggest/gen"
)

// ForgetUnshared deletes, through tx, the transaction of a write that took owner's sharing in space away (an unassign,
// Select All turned off, a departure), the Space's rows whose options came from a chat of owner's space no longer
// shares, and rings every member's devices when it deleted one, so their phones ask again for the options they hold
// (C12, RFC §7.6). It asks authz, as owner, which of those chats space still shares: one who is no member is shared
// none. Find and Put refuse those rows already, so validity never waits on this delete; it is security condition 1's
// duty, and the caller truncates control.db's WAL before it answers. It reports whether it deleted a row.
func ForgetUnshared(ctx context.Context, tx *sql.Tx, space, owner string, at time.Time) (bool, error) {
	db := suggestdb.New(tx)
	chats, err := db.ListSpaceDependencyChats(ctx, suggestdb.ListSpaceDependencyChatsParams{SpaceID: space,
		OwnerID: owner})
	if err != nil || len(chats) == 0 {
		return false, err
	}
	shared, err := authz.FilterSharedChats(ctx, tx, owner, space, map[string][]string{owner: chats})
	if err != nil {
		return false, err
	}
	var dropped int64
	for _, chat := range chats {
		if slices.Contains(shared[owner], chat) {
			continue
		}
		n, err := db.DropSpaceChatRows(ctx, suggestdb.DropSpaceChatRowsParams{SpaceID: space, OwnerID: owner,
			ChatKey: chat})
		if err != nil {
			return false, err
		}
		dropped += n
	}
	if dropped == 0 {
		return false, nil
	}
	return true, authz.RingMembers(ctx, tx, space, at)
}
