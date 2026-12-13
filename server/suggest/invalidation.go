package suggest

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"time"

	"telephone.computer/server/authz"
	suggestdb "telephone.computer/server/suggest/gen"
	"telephone.computer/shared/database"
)

// finishTimeout bounds FinishInvalidation, which the caller's cancellation cannot stop: the writer's wait, its
// transaction and up to two checkpoints, each of which waits out control.db's busy timeout at most.
const finishTimeout = 30 * time.Second

// Invalidation is what one tenant change touches that the cache's rows may depend on: the memories of Chat, when
// Memories is set, and Messages of Chat as targets: each edited, deleted, or replied to by a real reply, which is shown
// before the options (SU-2). Only a flagged message is counted as a target, since options are made for flagged targets
// alone, so no target_revs row is kept for a message no row can answer.
type Invalidation struct {
	Chat     Chat
	Memories bool
	Messages []string
}

// IsEmpty reports whether inv touches nothing, and so needs neither BeginInvalidation nor FinishInvalidation.
func (inv Invalidation) IsEmpty() bool { return !inv.Memories && len(inv.Messages) == 0 }

// InvalidationInFlight is the chats and canonical targets BeginInvalidation counted in flight, each once: what its
// FinishInvalidation takes, so nothing is resolved twice and the finish clears exactly the counts its begin set.
type InvalidationInFlight struct {
	chats   []Chat
	targets []Target
}

// IsEmpty reports whether inv touched nothing: a change no row can depend on, which needs no FinishInvalidation.
func (inv InvalidationInFlight) IsEmpty() bool { return len(inv.chats) == 0 && len(inv.targets) == 0 }

// BeginInvalidation, through tx, the control transaction committed before c's tenant transaction (RFC §7.6), moves the
// epoch of each chat and flagged target c touches and counts an invalidation of each in flight, so a row recorded
// before is stale at once and Put writes none until FinishInvalidation. A chat never registered has no target. It
// returns what it counted, which the caller's FinishInvalidation must take once the tenant transaction has ended,
// however it ended.
func BeginInvalidation(ctx context.Context, tx *sql.Tx, c Invalidation) (InvalidationInFlight, error) {
	var inv InvalidationInFlight
	if c.Memories {
		inv.chats = []Chat{c.Chat}
	}
	db := suggestdb.New(tx)
	if len(c.Messages) > 0 {
		canonical, ok, err := ReadCanonical(ctx, tx, c.Chat)
		if err != nil {
			return InvalidationInFlight{}, err
		}
		if ok {
			flagged, err := db.ListReplyable(ctx, suggestdb.ListReplyableParams{CanonicalID: canonical,
				Messages: c.Messages})
			if err != nil {
				return InvalidationInFlight{}, err
			}
			slices.Sort(flagged)
			for _, m := range slices.Compact(flagged) {
				inv.targets = append(inv.targets, Target{Canonical: canonical, Message: m})
			}
		}
	}
	for _, chat := range inv.chats {
		if err := db.BeginChat(ctx, suggestdb.BeginChatParams{OwnerID: chat.Owner, ChatKey: chat.Key}); err != nil {
			return InvalidationInFlight{}, err
		}
	}
	for _, t := range inv.targets {
		if err := db.BeginTarget(ctx, suggestdb.BeginTargetParams{CanonicalID: t.Canonical,
			MessageID: t.Message}); err != nil {
			return InvalidationInFlight{}, err
		}
	}
	return inv, nil
}

// FinishInvalidation ends inv once its tenant transaction has ended, committed or not, in one transaction of control: it moves
// each epoch again, so an epoch read while inv was in flight is stale, counts inv out, and deletes the rows depending
// on its chats and targets, returning their Spaces, each once. It runs under a context the caller's cancellation does
// not stop. Its transaction is never retried, since a second run would count out another change's invalidation. For an
// Edited or Deleted change it is control's Erase; if only its checkpoint failed, that alone runs once more, and an
// error then wraps database.ErrNotTruncated with the transaction standing. For a Deleted change, the same transaction
// rings each member of those Spaces.
func FinishInvalidation(ctx context.Context, control *database.File, inv InvalidationInFlight, removal Removal) (
	[]string, error,
) {
	if inv.IsEmpty() {
		return nil, nil
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), finishTimeout)
	defer cancel()
	write := control.Write
	if removal != Superseded {
		write = control.Erase
	}
	var spaces []string
	err := write(ctx, func(tx *sql.Tx) (err error) {
		if spaces, err = finishRows(ctx, suggestdb.New(tx), inv); err != nil || removal != Deleted {
			return err
		}
		return ringSpaces(ctx, tx, spaces)
	})
	if errors.Is(err, database.ErrNotTruncated) && control.Checkpoint(ctx) == nil {
		err = nil
	}
	return spaces, err
}

// finishRows counts inv out through db, moving each of its epochs again, and deletes the rows depending on it,
// returning their Spaces, each once.
func finishRows(ctx context.Context, db *suggestdb.Queries, inv InvalidationInFlight) ([]string, error) {
	var spaces []string
	for _, c := range inv.chats {
		if err := db.FinishChat(ctx, suggestdb.FinishChatParams{OwnerID: c.Owner, ChatKey: c.Key}); err != nil {
			return nil, err
		}
		dropped, err := db.DropChatRows(ctx, suggestdb.DropChatRowsParams{OwnerID: c.Owner, ChatKey: c.Key})
		if err != nil {
			return nil, err
		}
		spaces = append(spaces, dropped...)
	}
	for _, t := range inv.targets {
		if err := db.FinishTarget(ctx, suggestdb.FinishTargetParams{CanonicalID: t.Canonical,
			MessageID: t.Message}); err != nil {
			return nil, err
		}
		dropped, err := db.DropTargetRows(ctx, suggestdb.DropTargetRowsParams{CanonicalID: t.Canonical,
			MessageID: t.Message})
		if err != nil {
			return nil, err
		}
		spaces = append(spaces, dropped...)
	}
	slices.Sort(spaces)
	return slices.Compact(spaces), nil
}

// FinishLeftInvalidations does, in control.db open as control, what each FinishInvalidation an interrupted process
// never ran would have done: for every chat and target counted in flight, it moves the epoch, counts nothing in flight
// and deletes the rows depending on it. It then checkpoints control.db, whether it found one or not, since a crash
// after a FinishInvalidation committed and before its checkpoint leaves no count but leaves the deleted rows in the
// WAL. It rings every member of each Space a row went from, since it cannot tell a delete's rows from an edit's. It runs
// at every boot before anything serves, which is sound only because one process owns control.db and no search outlives
// it (RFC §7.1, §7.6). It returns how many chats and targets it found in flight.
func FinishLeftInvalidations(ctx context.Context, control *database.File) (n int64, err error) {
	err = control.Erase(ctx, func(tx *sql.Tx) error {
		db := suggestdb.New(tx)
		chats, err := db.ListPendingChats(ctx)
		if err != nil {
			return err
		}
		targets, err := db.ListPendingTargets(ctx)
		if err != nil {
			return err
		}
		var spaces []string
		for _, c := range chats {
			if err := db.EndChatInvalidations(ctx, suggestdb.EndChatInvalidationsParams(c)); err != nil {
				return err
			}
			dropped, err := db.DropChatRows(ctx, suggestdb.DropChatRowsParams(c))
			if err != nil {
				return err
			}
			spaces = append(spaces, dropped...)
		}
		for _, t := range targets {
			if err := db.EndTargetInvalidations(ctx, suggestdb.EndTargetInvalidationsParams(t)); err != nil {
				return err
			}
			dropped, err := db.DropTargetRows(ctx, suggestdb.DropTargetRowsParams(t))
			if err != nil {
				return err
			}
			spaces = append(spaces, dropped...)
		}
		n = int64(len(chats) + len(targets))
		slices.Sort(spaces)
		return ringSpaces(ctx, tx, slices.Compact(spaces))
	})
	return n, err
}

// ringSpaces rings every member of each of spaces, in tx, the transaction that deleted their rows.
func ringSpaces(ctx context.Context, tx *sql.Tx, spaces []string) error {
	now := time.Now()
	for _, space := range spaces {
		if err := authz.RingMembers(ctx, tx, space, now); err != nil {
			return err
		}
	}
	return nil
}
