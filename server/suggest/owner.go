package suggest

import (
	"context"
	"database/sql"

	suggestdb "telephone.computer/server/suggest/gen"
)

// ForgetOwner deletes, through tx, the transaction that deletes owner's account and the erasure's last write after it,
// every row of the suggestion cache that depends on a chat of theirs, and every chat epoch of theirs (RFC §7.6, §7.7).
// A row depends on owner's chat as the asker's copy of the target's chat, or as the chat of a memory it showed, so
// another member's row that showed one of owner's memories goes too: that memory is going. Its chats, memories and
// options go by their cascade. It reads no entitlement, so a lapsed Space's rows, which nothing else ends (SP-8), go
// too. Target revs and flags name no owner and stay.
//
// Deleting the epochs is safe because an owner id is never reused, and the same transaction takes the memberships and
// assignments every grant reads, so no Put writes a row on owner's chats again. A window run admitted before the
// deletion may still invalidate owner's chat after it, writing its epoch back, so the erasure runs ForgetOwner again
// once every holder of owner's tenant file has let go. It rings no one itself: a row depending on owner's chat is in a
// Space owner is a member of, since leaving one deletes such rows (ForgetUnshared), and the deletion's departure rings
// every member left of each such Space (authz.DepartSpaces). The caller truncates control.db's WAL before it answers
// (security condition 1).
func ForgetOwner(ctx context.Context, tx *sql.Tx, owner string) error {
	db := suggestdb.New(tx)
	if err := db.DropOwnerRows(ctx, owner); err != nil {
		return err
	}
	return db.DropOwnerEpochs(ctx, owner)
}
