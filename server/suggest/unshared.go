package suggest

import (
	"context"
	"database/sql"
	"slices"

	"telephone.computer/server/authz"
	suggestdb "telephone.computer/server/suggest/gen"
)

// ForgetUnshared deletes, through tx, the transaction of a write that took owner's sharing in space away (an unassign,
// Select All turned off, a departure), the Space's rows whose options came from a chat of owner's space no longer
// shares (C12, RFC §7.6). It asks authz, as owner, which of those chats space still shares by membership and
// assignment alone (authz.FilterSharedChatsByAssignment), paid for or not: one who is no member is shared none, and a
// lapsed Space keeps the rows of every chat still assigned (SP-8), since a lapse is no revocation. Find and Put refuse
// those rows already, so validity never waits on this delete; it is security condition 1's duty, and the caller rings
// the members and truncates control.db's WAL before it answers.
func ForgetUnshared(ctx context.Context, tx *sql.Tx, space, owner string) error {
	db := suggestdb.New(tx)
	chats, err := db.ListSpaceDependencyChats(ctx, suggestdb.ListSpaceDependencyChatsParams{SpaceID: space,
		OwnerID: owner})
	if err != nil || len(chats) == 0 {
		return err
	}
	shared, err := authz.FilterSharedChatsByAssignment(ctx, tx, owner, space, map[string][]string{owner: chats})
	if err != nil {
		return err
	}
	for _, chat := range chats {
		if slices.Contains(shared[owner], chat) {
			continue
		}
		if err := db.DropSpaceChatRows(ctx, suggestdb.DropSpaceChatRowsParams{SpaceID: space, OwnerID: owner,
			ChatKey: chat}); err != nil {
			return err
		}
	}
	return nil
}
