package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/event"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
)

// ObserveChat streams the chat req names as its conversation's bar draws it, as ChatService.ObserveChat does: a
// snapshot of its one row, or of none when the phone holds no such chat, and then keyed changes, the chat's removal
// once it is gone among them. networks names each network by its id (account.network), as its connector names it. A
// timed mute or a change in the bridge's in-memory typing can also refresh the row.
func (s *Store) ObserveChat(ctx context.Context, req *corev1.ObserveChatRequest, networks map[string]string,
	readTyping func(chat int64) ([]string, <-chan struct{}),
	send func(*corev1.ObserveChatResponse) error) error {
	params := coredb.ListChatBarParams{DirectKind: string(database.RoomTypeDM), Key: req.ChatKey}
	return observe(ctx, s, func(ctx context.Context, q *coredb.Queries, now time.Time) ([]*corev1.ChatRow,
		time.Time, <-chan struct{}, error) {
		chats, err := q.ListChatBar(ctx, params)
		if err != nil {
			return nil, time.Time{}, nil, err
		}
		rows := make([]*corev1.ChatRow, len(chats))
		var changes time.Time
		var wake <-chan struct{}
		for i, chat := range chats {
			funded, err := isChatFunded(ctx, q, chat.Key)
			if err != nil {
				return nil, time.Time{}, nil, err
			}
			if rows[i], err = buildChatRow(chat, funded, networks, now); err != nil {
				return nil, time.Time{}, nil, err
			}
			if readTyping != nil {
				var senders []string
				senders, wake = readTyping(chat.ID)
				if rows[i].Typing, err = listTypists(ctx, q, chat.ID, senders); err != nil {
					return nil, time.Time{}, nil, err
				}
			}
			changes = pickEarlierChatChange(changes, findChatMuteEnd(chat.MutedUntil, now))
		}
		return rows, changes, wake, nil
	}, corev1.NewObserveChatResponse, send)
}

func listTypists(ctx context.Context, q *coredb.Queries, chat int64, senders []string) ([]*corev1.Typist, error) {
	if len(senders) == 0 {
		return nil, nil
	}
	ids, err := json.Marshal(senders)
	if err != nil {
		return nil, err
	}
	names, err := q.ListSenderNames(ctx, coredb.ListSenderNamesParams{ChatID: chat, Ids: string(ids)})
	if err != nil {
		return nil, err
	}
	bySender := make(map[string]string, len(names))
	for _, name := range names {
		bySender[name.ID] = name.DisplayName
	}
	typists := make([]*corev1.Typist, len(senders))
	for i, sender := range senders {
		typists[i] = &corev1.Typist{Name: bySender[sender]}
	}
	return typists, nil
}

// ErrNoChat is a chat key that names no chat the phone holds.
var ErrNoChat = errors.New("the key names no chat")

// FindChatID returns the id of the chat its key names, as the outbox names a chat, or ErrNoChat.
func (s *Store) FindChatID(ctx context.Context, key string) (id int64, err error) {
	err = s.Read(ctx, func(q *coredb.Queries) (err error) {
		id, err = findChatID(ctx, q, key)
		return err
	})
	return id, err
}

// findChatID is FindChatID inside a transaction q already holds, so a write can name the chat it changes.
func findChatID(ctx context.Context, q *coredb.Queries, key string) (int64, error) {
	chat, err := q.LoadChat(ctx, key)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrNoChat
	}
	return chat.ID, err
}

// buildChatRow returns a chat as its conversation's bar draws it at now, as buildInboxRow draws it in the list: its
// title is the chat's own and its initials are the title's, and it is muted while its mute has not ended. Its
// capabilities are always present, since the apps' decoders require them, and are what its stored room features state
// (BuildChatCapabilities), so no screen offers an action the source may refuse. Its history is buildChatHistory's,
// with credits when a Space funds the chat.
func buildChatRow(chat coredb.ListChatBarRow, funded bool, networks map[string]string, now time.Time) (
	*corev1.ChatRow, error,
) {
	features, err := parseChatFeatures(chat.Capabilities)
	if err != nil {
		return nil, err
	}
	return &corev1.ChatRow{Key: chat.Key, Title: chat.Title, Initials: deriveInitials(chat.Title), Avatar: chat.Avatar,
		AccountKey: canon.FormatAccountKey(chat.Network, chat.LoginID), NetworkName: networks[chat.Network],
		Kind: classifyChat(chat.Direct), Muted: !findChatMuteEnd(chat.MutedUntil, now).IsZero(),
		Capabilities: BuildChatCapabilities(features, PostingRights{Membership: event.Membership(chat.Membership),
			MessageLevel: int(chat.MessageLevel), OwnLevel: int(chat.OwnLevel)}),
		History: buildChatHistory(chat, funded)}, nil
}

// buildChatHistory returns the history ring's numbers (RFC §6.4): the messages the chat holds, those its network has
// handed over that it does not yet, and their sum as the total. The network gives no total, so until it says it holds
// no older history the total is only what it has shown, and estimated. A Space that funds the chat pays a credit for
// each message left to load (C134).
func buildChatHistory(chat coredb.ListChatBarRow, funded bool) *corev1.ChatHistory {
	loaded, loading := uint64(chat.Loaded), uint64(chat.Pending)
	history := &corev1.ChatHistory{Total: loaded + loading, Loaded: loaded, Loading: loading,
		TotalEstimated: !chat.Complete, Sync: chat.Sync}
	if funded {
		history.Credits = &corev1.HistoryCredits{Messages: loading}
	}
	return history
}

// isChatFunded reports whether the server's state the device last read funds the chat keyed key (Funded). Before the
// first read it funds none.
func isChatFunded(ctx context.Context, q *coredb.Queries, key string) (bool, error) {
	state, _, err := ReadHeldState(ctx, q)
	return NewFunded(state).IsFunded(key), err
}

// classifyChat returns a chat's kind as every read of a chat names it: direct for a chat with one person (bridgev2's
// RoomTypeDM), else a group.
func classifyChat(direct bool) corev1.ChatKind {
	if direct {
		return corev1.ChatKind_CHAT_KIND_DIRECT
	}
	return corev1.ChatKind_CHAT_KIND_GROUP
}

// findChatMuteEnd is when a chat whose mute ends at mutedUntil (chat.muted_until) stops being muted, as seen at now:
// that instant while the chat is muted, and the zero time when it is not. A chat is muted while this is not zero, and a
// read of it changes by the clock at this instant.
func findChatMuteEnd(mutedUntil int64, now time.Time) time.Time {
	if mutedUntil <= now.UnixMilli() {
		return time.Time{}
	}
	return time.UnixMilli(mutedUntil)
}

// pickEarlierChatChange is the earlier of two instants a read changes at by the clock, where the zero time is never.
func pickEarlierChatChange(a, b time.Time) time.Time {
	if a.IsZero() || (!b.IsZero() && b.Before(a)) {
		return b
	}
	return a
}
