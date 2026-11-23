package suggest

import (
	"context"
	"database/sql"

	suggestdb "telephone.computer/server/suggest/gen"
)

// Chat is a chat by its owner and chat key: a tenant file, and a chat in it.
type Chat struct{ Owner, Key string }

// Target is the message options answer: Message of Chat.
type Target struct {
	Chat
	Message string
}

// Epochs are what a search read of the cache's epochs, in the transaction that granted its chats: the Space's access
// epoch, the target's rev, and the epoch of every chat it was granted. A cache write of options made from its hits is
// conditional on them.
type Epochs struct {
	Access int64
	Target int64
	Chats  map[Chat]int64
}

// ReadEpochs reads through tx, the control transaction in which a search was granted its chats, the access epoch of
// space, the rev of target, and the epoch of each chat granted, by owner: what a cache write is conditional on.
func ReadEpochs(ctx context.Context, tx *sql.Tx, space string, target Target, granted map[string][]string) (
	epochs Epochs, err error,
) {
	db := suggestdb.New(tx)
	epochs.Chats = map[Chat]int64{}
	if epochs.Access, err = db.AccessEpoch(ctx, space); err != nil {
		return epochs, err
	}
	if epochs.Target, err = readTargetRev(ctx, db, target); err != nil {
		return epochs, err
	}
	for owner, chats := range granted {
		moved, err := readChatEpochs(ctx, db, owner, chats)
		if err != nil {
			return epochs, err
		}
		for _, chat := range chats {
			c := Chat{owner, chat}
			epochs.Chats[c] = moved[c]
		}
	}
	return epochs, nil
}
