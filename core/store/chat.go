package store

import (
	"context"
	"time"

	"maunium.net/go/mautrix/bridgev2/database"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/chatkey"
)

// ObserveChat streams the chat req names as its conversation's bar draws it, as ChatService.ObserveChat does: a
// snapshot of its one row, or of none when the phone holds no such chat, and then keyed changes, the chat's removal
// once it is gone among them. networks names each network by its id (account.network), as its connector names it. A
// timed mute ends by the clock, so the row changes then with no write.
func (s *Store) ObserveChat(ctx context.Context, req *corev1.ObserveChatRequest, networks map[string]string,
	send func(*corev1.ObserveChatResponse) error) error {
	params := coredb.ChatBarParams{DirectKind: string(database.RoomTypeDM), Key: req.ChatKey}
	return Observe(ctx, s, func(ctx context.Context, q *coredb.Queries, now time.Time) ([]*corev1.ChatRow,
		time.Time, error) {
		chats, err := q.ChatBar(ctx, params)
		if err != nil {
			return nil, time.Time{}, err
		}
		rows := make([]*corev1.ChatRow, len(chats))
		var changes time.Time
		for i, chat := range chats {
			rows[i] = chatRow(chat, networks, now)
			changes = earliest(changes, muteEnd(chat.MutedUntil, now))
		}
		return rows, changes, nil
	}, corev1.NewObserveChatResponse, send)
}

// chatRow is a chat as its conversation's bar draws it at now, as inboxRow draws it in the list: its title is the
// chat's own and its initials are the title's, and it is muted while its mute has not ended. Its capabilities are
// always present, since the apps' decoders require them, and allow nothing until the chat's room features are mapped
// to them, so no screen offers an action the source may refuse. Nobody is typing until typing is kept.
func chatRow(chat coredb.ChatBarRow, networks map[string]string, now time.Time) *corev1.ChatRow {
	return &corev1.ChatRow{Key: chat.Key, Title: chat.Title, Initials: initials(chat.Title), Avatar: chat.Avatar,
		AccountKey: chatkey.AccountKey(chat.Network, chat.LoginID), NetworkName: networks[chat.Network],
		Kind: chatKind(chat.Direct), Muted: !muteEnd(chat.MutedUntil, now).IsZero(),
		Capabilities: &corev1.ChatCapabilities{},
		History:      &corev1.ChatHistory{Sync: corev1.HistorySync_HISTORY_SYNC_DEFAULT}}
}

// chatKind is a chat's kind as every read of a chat names it: direct for a chat with one person (bridgev2's
// RoomTypeDM), else a group.
func chatKind(direct bool) corev1.ChatKind {
	if direct {
		return corev1.ChatKind_CHAT_KIND_DIRECT
	}
	return corev1.ChatKind_CHAT_KIND_GROUP
}

// muteEnd is when a chat whose mute ends at mutedUntil (chat.muted_until) stops being muted, as seen at now: that
// instant while the chat is muted, and the zero time when it is not. A chat is muted while this is not zero, and a
// read of it changes by the clock at this instant.
func muteEnd(mutedUntil int64, now time.Time) time.Time {
	if mutedUntil <= now.UnixMilli() {
		return time.Time{}
	}
	return time.UnixMilli(mutedUntil)
}

// earliest is the earlier of two instants a read changes at by the clock, where the zero time is never.
func earliest(a, b time.Time) time.Time {
	if a.IsZero() || (!b.IsZero() && b.Before(a)) {
		return b
	}
	return a
}
