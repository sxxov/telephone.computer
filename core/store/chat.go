package store

import (
	"context"
	"slices"
	"time"

	"google.golang.org/protobuf/proto"
	"maunium.net/go/mautrix/bridgev2/database"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/chatkey"
	apiv1 "telephone.computer/shared/gen/api/v1"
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
			funded, err := funds(ctx, q, chat.Key)
			if err != nil {
				return nil, time.Time{}, err
			}
			rows[i] = chatRow(chat, funded, networks, now)
			changes = earliest(changes, muteEnd(chat.MutedUntil, now))
		}
		return rows, changes, nil
	}, corev1.NewObserveChatResponse, send)
}

// chatRow is a chat as its conversation's bar draws it at now, as inboxRow draws it in the list: its title is the
// chat's own and its initials are the title's, and it is muted while its mute has not ended. Its capabilities are
// always present, since the apps' decoders require them, and allow nothing until the chat's room features are mapped
// to them, so no screen offers an action the source may refuse. Nobody is typing until typing is kept. Its history is
// chatHistory's, with credits when a Space funds the chat.
func chatRow(chat coredb.ChatBarRow, funded bool, networks map[string]string, now time.Time) *corev1.ChatRow {
	return &corev1.ChatRow{Key: chat.Key, Title: chat.Title, Initials: initials(chat.Title), Avatar: chat.Avatar,
		AccountKey: chatkey.AccountKey(chat.Network, chat.LoginID), NetworkName: networks[chat.Network],
		Kind: chatKind(chat.Direct), Muted: !muteEnd(chat.MutedUntil, now).IsZero(),
		Capabilities: &corev1.ChatCapabilities{}, History: chatHistory(chat, funded)}
}

// chatHistory is the history ring's numbers (RFC §6.4): the messages the chat holds, those its network has handed over
// that it does not yet, and their sum as the total. The network gives no total, so until it says it holds no older
// history the total is only what it has shown, and estimated. A Space that funds the chat pays a credit for each
// message left to load (C134).
func chatHistory(chat coredb.ChatBarRow, funded bool) *corev1.ChatHistory {
	loaded, loading := uint64(chat.Loaded), uint64(chat.Pending)
	history := &corev1.ChatHistory{Total: loaded + loading, Loaded: loaded, Loading: loading,
		TotalEstimated: !chat.Complete, Sync: corev1.HistorySync_HISTORY_SYNC_DEFAULT}
	if chat.FullSync {
		history.Sync = corev1.HistorySync_HISTORY_SYNC_FULL
	}
	if funded {
		history.Credits = &corev1.HistoryCredits{Messages: loading}
	}
	return history
}

// funds says whether the server's state the device last read funds the chat keyed key, as its funded field says:
// every chat under Select All, else those it names. Before the first read it funds none.
func funds(ctx context.Context, q *coredb.Queries, key string) (bool, error) {
	state, _, err := HeldState(ctx, q)
	if err != nil {
		return false, err
	}
	_, named := slices.BinarySearch(state.GetFunded().GetKeys(), key)
	return state.GetFunded().GetSelectAll() || named, nil
}

// HeldState is the server's state the device last read (server_state), and its ETag: an empty state and "" before the
// first read.
func HeldState(ctx context.Context, q *coredb.Queries) (*apiv1.GetStateResponse, string, error) {
	held, err := q.ServerState(ctx)
	if err != nil || len(held) == 0 {
		return &apiv1.GetStateResponse{}, "", err
	}
	state := &apiv1.GetStateResponse{}
	return state, held[0].Etag, proto.Unmarshal(held[0].State, state)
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
