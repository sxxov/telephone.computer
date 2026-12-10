// Package suggest keeps a Space's reply options (RFC §7.5, §7.6), which Space search's hits (server/search) are
// generated from, and which messages need a reply. A target is a message of a canonical chat, so every member of a
// group answers one target with one row and one flag (C104). The cache keeps the options valid only while the epochs
// its generation read still hold, and a write is conditional on them in the same control transaction.
package suggest

import (
	"context"
	"database/sql"
	"time"

	suggestdb "telephone.computer/server/suggest/gen"
	"telephone.computer/shared/database"
)

// Key is a cache row's key (RFC §7.6): the Space, the target, and the model and prompt revision of the generation. A
// model or prompt change is a new key.
type Key struct {
	Space         string
	Target        Target
	Model, Prompt string
}

// Option is a reply option: what the model wrote, as a memory's content is, and the memories it cites.
type Option struct {
	Text     string
	Memories []Dependency
}

// Dependency is a memory a row's options came from.
type Dependency struct {
	Chat
	Memory string
}

// Entry is what a generation writes: its key, when it began, the epochs its search read, the memories its options came
// from, and its options.
type Entry struct {
	Key
	Generation   time.Time
	Epochs       Epochs
	Dependencies []Dependency
	Options      []Option
}

// Find returns k's options while its row is valid, reading through tx: the Space's access epoch, the target's rev and
// the epoch of every chat its options came from are those its generation read. A stale row, or none, is a miss.
func Find(ctx context.Context, tx *sql.Tx, k Key) ([]Option, bool, error) {
	db := suggestdb.New(tx)
	ids, err := db.ListValidRow(ctx, suggestdb.ListValidRowParams{SpaceID: k.Space, CanonicalID: k.Target.Canonical,
		MessageID: k.Target.Message, Model: k.Model, Prompt: k.Prompt})
	if err != nil || len(ids) == 0 {
		return nil, false, err
	}
	rows, err := db.ListOptions(ctx, ids[0])
	if err != nil {
		return nil, false, err
	}
	cited, err := db.ListOptionMemories(ctx, ids[0])
	if err != nil {
		return nil, false, err
	}
	options := make([]Option, len(rows))
	at := make(map[int64]int, len(rows))
	for i, row := range rows {
		options[i], at[row.Position] = Option{Text: row.Text}, i
	}
	for _, m := range cited {
		o := &options[at[m.Position]]
		o.Memories = append(o.Memories, Dependency{Chat{m.OwnerID, m.ChatKey}, m.MemoryID})
	}
	return options, true, nil
}

// Put writes e's row through tx, a control transaction, at at, only if every epoch e's search read still holds: the
// Space's access epoch, the target's rev, and the epoch of each chat a dependency is of, which the search must have
// been granted. It replaces a row of an older generation and leaves a newer one. It reports whether it wrote. An
// option may cite only a memory among e's dependencies, or the write fails.
func Put(ctx context.Context, tx *sql.Tx, e Entry, at time.Time) (bool, error) {
	db := suggestdb.New(tx)
	if ok, err := isEntryCurrent(ctx, db, e); err != nil || !ok {
		return false, err
	}
	rows, err := db.ListGeneration(ctx, suggestdb.ListGenerationParams{SpaceID: e.Space,
		CanonicalID: e.Target.Canonical, MessageID: e.Target.Message, Model: e.Model, Prompt: e.Prompt})
	if err != nil {
		return false, err
	}
	for _, row := range rows {
		if row.Generation >= e.Generation.UnixMilli() {
			return false, nil
		}
		if err := db.DropRow(ctx, row.ID); err != nil {
			return false, err
		}
	}
	id, err := db.AddRow(ctx, suggestdb.AddRowParams{SpaceID: e.Space, CanonicalID: e.Target.Canonical,
		MessageID: e.Target.Message, Model: e.Model, Prompt: e.Prompt, AccessEpoch: e.Epochs.Access,
		TargetRev: e.Epochs.Target, Generation: e.Generation.UnixMilli(), WrittenAt: at.UnixMilli()})
	if err != nil {
		return false, err
	}
	for _, d := range e.Dependencies {
		if err := db.AddDependency(ctx, suggestdb.AddDependencyParams{CacheID: id, OwnerID: d.Owner, ChatKey: d.Key,
			MemoryID: d.Memory, ChatEpoch: e.Epochs.Chats[d.Chat]}); err != nil {
			return false, err
		}
	}
	for i, o := range e.Options {
		if err := db.AddOption(ctx, suggestdb.AddOptionParams{CacheID: id, Position: int64(i), Text: o.Text}); err != nil {
			return false, err
		}
		for _, m := range o.Memories {
			if err := db.AddOptionMemory(ctx, suggestdb.AddOptionMemoryParams{CacheID: id, Position: int64(i),
				OwnerID: m.Owner, ChatKey: m.Key, MemoryID: m.Memory}); err != nil {
				return false, err
			}
		}
	}
	return true, nil
}

func isEntryCurrent(ctx context.Context, db *suggestdb.Queries, e Entry) (bool, error) {
	access, err := db.ReadAccessEpoch(ctx, e.Space)
	if err != nil || access != e.Epochs.Access {
		return false, err
	}
	rev, err := readTargetRev(ctx, db, e.Target)
	if err != nil || rev != e.Epochs.Target {
		return false, err
	}
	byOwner := map[string][]string{}
	for _, d := range e.Dependencies {
		if _, ok := e.Epochs.Chats[d.Chat]; !ok {
			return false, nil
		}
		byOwner[d.Owner] = append(byOwner[d.Owner], d.Key)
	}
	for owner, chats := range byOwner {
		moved, err := readChatEpochs(ctx, db, owner, chats)
		if err != nil {
			return false, err
		}
		for _, chat := range chats {
			c := Chat{owner, chat}
			if moved[c] != e.Epochs.Chats[c] {
				return false, nil
			}
		}
	}
	return true, nil
}

// BumpChat moves c's epoch through tx, a control transaction, which every row depending on it is stale after: before
// the tenant transaction that invalidates or supersedes a memory of c, or deletes or edits a source in it (RFC §7.6).
func BumpChat(ctx context.Context, tx *sql.Tx, c Chat) error {
	return suggestdb.New(tx).BumpChat(ctx, suggestdb.BumpChatParams{OwnerID: c.Owner, ChatKey: c.Key})
}

// BumpTarget moves t's rev through tx, a control transaction, which its rows are stale after: with a real reply to it,
// or an edit or delete of it.
func BumpTarget(ctx context.Context, tx *sql.Tx, t Target) error {
	return suggestdb.New(tx).BumpTarget(ctx, suggestdb.BumpTargetParams{CanonicalID: t.Canonical, MessageID: t.Message})
}

// Expire deletes, in control.db open as control, every row written before before: at every boot, before is when the
// last restore began (replica.ReadRestoredMarker), zero if none did, since a restored row may cite memories newer than
// its tenant file's copy (RFC §7.2). It returns how many rows it deleted.
func Expire(ctx context.Context, control *database.File, before time.Time) (n int64, err error) {
	if before.IsZero() {
		return 0, nil
	}
	err = control.Write(ctx, func(tx *sql.Tx) error {
		n, err = suggestdb.New(tx).Expire(ctx, before.UnixMilli())
		return err
	})
	return n, err
}

// readTargetRev is t's rev: 0 until it moves.
func readTargetRev(ctx context.Context, db *suggestdb.Queries, t Target) (int64, error) {
	revs, err := db.ListTargetRev(ctx, suggestdb.ListTargetRevParams{CanonicalID: t.Canonical, MessageID: t.Message})
	if err != nil || len(revs) == 0 {
		return 0, err
	}
	return revs[0], nil
}

// readChatEpochs is the epoch of each of owner's chats that has moved; one missing is at 0.
func readChatEpochs(ctx context.Context, db *suggestdb.Queries, owner string, chats []string) (map[Chat]int64, error) {
	rows, err := db.ListChatEpochs(ctx, suggestdb.ListChatEpochsParams{OwnerID: owner, Chats: chats})
	if err != nil {
		return nil, err
	}
	moved := make(map[Chat]int64, len(rows))
	for _, row := range rows {
		moved[Chat{owner, row.ChatKey}] = row.Epoch
	}
	return moved, nil
}

// Chat is a chat by its owner and chat key: a tenant file, and a chat in it.
type Chat struct{ Owner, Key string }

// Target is the message options answer: Message of the canonical chat Canonical, the conversation every member's copy
// of it shares (canon.FormatCanonicalID), since a chat key differs on each member's account.
type Target struct {
	Canonical, Message string
}

// ReadCanonical returns, through tx, the canonical id of c from its registration (ChatService.RegisterChats), and false
// when c was never registered.
func ReadCanonical(ctx context.Context, tx *sql.Tx, c Chat) (string, bool, error) {
	ids, err := suggestdb.New(tx).ListCanonicalID(ctx, suggestdb.ListCanonicalIDParams{OwnerID: c.Owner,
		ChatKey: c.Key})
	if err != nil || len(ids) == 0 {
		return "", false, err
	}
	return ids[0], true, nil
}

// ListCopies returns, through tx, every registered chat that is a copy of the canonical chat canonical: one for each
// member's account that holds it.
func ListCopies(ctx context.Context, tx *sql.Tx, canonical string) ([]Chat, error) {
	rows, err := suggestdb.New(tx).ListCopies(ctx, canonical)
	if err != nil {
		return nil, err
	}
	copies := make([]Chat, len(rows))
	for i, row := range rows {
		copies[i] = Chat{row.OwnerID, row.ChatKey}
	}
	return copies, nil
}
