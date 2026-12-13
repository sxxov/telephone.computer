package suggest

import (
	"context"
	"database/sql"

	suggestdb "telephone.computer/server/suggest/gen"
)

// Epochs are what a search read of the cache's epochs, in the transaction that granted its chats: the Space's access
// epoch, the target's rev, and the epoch of every chat it was granted. A cache write of options made from its hits is
// conditional on them.
type Epochs struct {
	Access int64
	Target int64
	Chats  map[Chat]int64
}

// ReadEpochs reads through tx, the control transaction in which a search was granted its chats, the access epoch of
// space, the rev of target, and the epoch of each chat granted, by owner: what a cache write is conditional on. It
// refuses a target not flagged as needing a reply with ErrNotFlagged. A flag never clears (C24), and control.db's one
// writer orders this read before any BeginInvalidation that could skip the target, so that begin sees the flag and
// counts it.
func ReadEpochs(ctx context.Context, tx *sql.Tx, space string, target Target, granted map[string][]string) (
	epochs Epochs, err error,
) {
	db := suggestdb.New(tx)
	flagged, err := db.ListReplyable(ctx, suggestdb.ListReplyableParams{CanonicalID: target.Canonical,
		Messages: []string{target.Message}})
	if err != nil {
		return epochs, err
	}
	if len(flagged) == 0 {
		return epochs, ErrNotFlagged
	}
	epochs.Chats = map[Chat]int64{}
	if epochs.Access, err = db.ReadAccessEpoch(ctx, space); err != nil {
		return epochs, err
	}
	rev, err := readTargetRev(ctx, db, target)
	if err != nil {
		return epochs, err
	}
	epochs.Target = rev.at
	for owner, chats := range granted {
		moved, err := readChatEpochs(ctx, db, owner, chats)
		if err != nil {
			return epochs, err
		}
		for _, chat := range chats {
			c := Chat{owner, chat}
			epochs.Chats[c] = moved[c].at
		}
	}
	return epochs, nil
}
