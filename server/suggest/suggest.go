// Package suggest keeps a Space's reply options (RFC §7.5, §7.6), which Space search's hits (server/search) are
// generated from, and which messages need a reply. A target is a message of a canonical chat, so every member of a
// group answers one target with one row and one flag (C104). A row depends on the asker's copy of the target's chat,
// which its options were written from, and on each chat a memory its generation was shown came from. The cache keeps
// the options valid only while the epochs its generation read still hold, and a write is conditional on them in the
// same control transaction, and refused while a tenant change to a chat or target it depends on is in flight
// (BeginInvalidation, FinishInvalidation).
package suggest

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"time"

	"telephone.computer/server/authz"
	"telephone.computer/server/ingest"
	suggestdb "telephone.computer/server/suggest/gen"
	"telephone.computer/shared/database"
	"telephone.computer/shared/sensitive"
)

// ErrNotFlagged is why ReadEpochs refuses a target no member's window flagged as needing a reply: options are made
// for flagged targets alone, and an invalidation counts only flagged targets, so a row for an unflagged one would
// outlive an edit or a delete of it. A caller answers it as a failed precondition.
var ErrNotFlagged = errors.New("the target is not flagged as needing a reply: options are made only for flagged targets")

// Key is a cache row's key (RFC §7.6): the Space, the target, and the model and prompt revision of the generation. A
// model or prompt change is a new key.
type Key struct {
	Space         string
	Target        Target
	Model, Prompt string
}

// Option is a reply option: what the model wrote, sensitive as a memory's content is, and the memories it cites.
type Option struct {
	Text     sensitive.Text
	Memories []Dependency
}

// Dependency is a memory a row's options came from.
type Dependency struct {
	Chat
	Memory string
}

// Entry is what a generation writes: its key, the chat its target was read from, when it began, the epochs it read,
// every memory it was shown, and its options.
type Entry struct {
	Key
	// TargetChat is the asker's copy of the target's chat, (caller, chat key) as the request named it: the target and
	// the messages it is read with came from it, so the row depends on it as on a memory's chat (proposal 0049).
	TargetChat   Chat
	Generation   time.Time
	Epochs       Epochs
	Dependencies []Dependency
	Options      []Option
}

// listChats is every chat e depends on, each once: its target's chat, then each chat a memory it was shown came from.
func (e Entry) listChats() []Chat {
	chats := []Chat{e.TargetChat}
	for _, d := range e.Dependencies {
		if !slices.Contains(chats, d.Chat) {
			chats = append(chats, d.Chat)
		}
	}
	return chats
}

// Find returns k's options to actor while its row is valid, reading through tx: the target's rev and the epoch of every
// chat it depends on, the one its target was read from and each a memory came from, are those its generation read, and
// k's Space shares every such chat with actor now (authz.CheckSharedChats), decided in tx, so no caller can skip it. A
// stale row, an unshared one, or none, is a miss.
func Find(ctx context.Context, tx *sql.Tx, actor string, k Key) ([]Option, bool, error) {
	db := suggestdb.New(tx)
	ids, err := db.ListValidRow(ctx, suggestdb.ListValidRowParams{SpaceID: k.Space, CanonicalID: k.Target.Canonical,
		MessageID: k.Target.Message, Model: k.Model, Prompt: k.Prompt})
	if err != nil || len(ids) == 0 {
		return nil, false, err
	}
	deps, err := db.ListDependencyChats(ctx, ids[0])
	if err != nil {
		return nil, false, err
	}
	chats := make([]Chat, len(deps))
	for i, d := range deps {
		chats[i] = Chat{d.OwnerID, d.ChatKey}
	}
	if ok, err := isShared(ctx, tx, actor, k.Space, chats); err != nil || !ok {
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

// CheckEntry reports, through tx, a control transaction, whether e's options may still reach actor: e's Space shares
// every chat e depends on with actor now (authz.CheckSharedChats), its target's chat and each chat a dependency is of;
// every epoch e read still holds, the target's rev and the epoch of each such chat, which e must carry; and no
// invalidation of the target or of such a chat is in flight, since the tenant change it guards may not have committed
// when the epoch was read. Put decides it before it writes, and an Ask, which writes nothing, before it answers.
func CheckEntry(ctx context.Context, tx *sql.Tx, actor string, e Entry) (bool, error) {
	chats := e.listChats()
	if ok, err := isShared(ctx, tx, actor, e.Space, chats); err != nil || !ok {
		return false, err
	}
	return isEntryCurrent(ctx, suggestdb.New(tx), e, chats)
}

// Put writes e's row for actor through tx, a control transaction, at at, only if CheckEntry passes in tx, so no caller
// can skip it. It replaces a row of an older generation and leaves a newer one. It reports whether it wrote. An option
// citing a memory outside e's dependencies fails the write.
func Put(ctx context.Context, tx *sql.Tx, actor string, e Entry, at time.Time) (bool, error) {
	if ok, err := CheckEntry(ctx, tx, actor, e); err != nil || !ok {
		return false, err
	}
	db := suggestdb.New(tx)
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
		MessageID: e.Target.Message, Model: e.Model, Prompt: e.Prompt, TargetRev: e.Epochs.Target,
		Generation: e.Generation.UnixMilli(), WrittenAt: at.UnixMilli()})
	if err != nil {
		return false, err
	}
	for _, c := range e.listChats() {
		if err := db.AddChat(ctx, suggestdb.AddChatParams{CacheID: id, OwnerID: c.Owner, ChatKey: c.Key,
			ChatEpoch: e.Epochs.Chats[c]}); err != nil {
			return false, err
		}
	}
	for _, d := range e.Dependencies {
		if err := db.AddDependency(ctx, suggestdb.AddDependencyParams{CacheID: id, OwnerID: d.Owner, ChatKey: d.Key,
			MemoryID: d.Memory}); err != nil {
			return false, err
		}
	}
	for i, o := range e.Options {
		if err := ingest.AddOption(ctx, db, suggestdb.AddOptionParams{CacheID: id, Position: int64(i)}, o.Text); err != nil {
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

// isShared reports whether space shares every one of chats with actor now, by authz's one decision.
func isShared(ctx context.Context, tx *sql.Tx, actor, space string, chats []Chat) (bool, error) {
	asked := map[string][]string{}
	for _, c := range chats {
		asked[c.Owner] = append(asked[c.Owner], c.Key)
	}
	return authz.CheckSharedChats(ctx, tx, actor, space, asked)
}

// isEntryCurrent reports whether every epoch e read still holds, with none in flight: its target's rev, and the epoch
// of each of chats, the chats it depends on, which e must carry.
func isEntryCurrent(ctx context.Context, db *suggestdb.Queries, e Entry, chats []Chat) (bool, error) {
	rev, err := readTargetRev(ctx, db, e.Target)
	if err != nil || rev.at != e.Epochs.Target || rev.pending > 0 {
		return false, err
	}
	byOwner := map[string][]string{}
	for _, c := range chats {
		if _, ok := e.Epochs.Chats[c]; !ok {
			return false, nil
		}
		byOwner[c.Owner] = append(byOwner[c.Owner], c.Key)
	}
	for owner, chats := range byOwner {
		moved, err := readChatEpochs(ctx, db, owner, chats)
		if err != nil {
			return false, err
		}
		for _, chat := range chats {
			c := Chat{owner, chat}
			if moved[c].at != e.Epochs.Chats[c] || moved[c].pending > 0 {
				return false, nil
			}
		}
	}
	return true, nil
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

// mark is an epoch or a rev as read, with how many invalidations of its chat or target are in flight.
type mark struct{ at, pending int64 }

// readTargetRev is t's rev: 0, with none in flight, until it moves.
func readTargetRev(ctx context.Context, db *suggestdb.Queries, t Target) (mark, error) {
	revs, err := db.ListTargetRev(ctx, suggestdb.ListTargetRevParams{CanonicalID: t.Canonical, MessageID: t.Message})
	if err != nil || len(revs) == 0 {
		return mark{}, err
	}
	return mark{revs[0].Rev, revs[0].Pending}, nil
}

// readChatEpochs is the epoch of each of owner's chats that has moved; one missing is at 0, with none in flight.
func readChatEpochs(ctx context.Context, db *suggestdb.Queries, owner string, chats []string) (map[Chat]mark, error) {
	rows, err := db.ListChatEpochs(ctx, suggestdb.ListChatEpochsParams{OwnerID: owner, Chats: chats})
	if err != nil {
		return nil, err
	}
	moved := make(map[Chat]mark, len(rows))
	for _, row := range rows {
		moved[Chat{owner, row.ChatKey}] = mark{row.Epoch, row.Pending}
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
