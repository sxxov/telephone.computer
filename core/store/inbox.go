package store

import (
	"context"
	"encoding/json"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"
	"maunium.net/go/mautrix/bridgev2/database"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
)

// An unset filter opens the main list, like INBOX_FILTER_ALL.
var inboxFilters = map[corev1.InboxFilter]coredb.ListInboxParams{
	corev1.InboxFilter_INBOX_FILTER_ALL:      {},
	corev1.InboxFilter_INBOX_FILTER_ARCHIVED: {Archived: true},
}

// ObserveInbox streams the chat list req's filter picks, as InboxService.ObserveInbox does: up to req.Limit chats of
// every account (or of the Space req.SpaceKey names, as the server's state the device last read assigns them), the pinned first by their rank and then the rest by last activity, as a snapshot and then keyed
// changes. networks names each network by its id (account.network), as its connector names it, for the badge. A
// chat's timed mute ends by the clock, so the list changes then with no write.
func (s *Store) ObserveInbox(ctx context.Context, req *corev1.ObserveInboxRequest, networks map[string]string,
	send func(*corev1.ObserveInboxResponse) error) error {
	noStatus, err := corev1.MessageStatus_MESSAGE_STATUS_UNKNOWN.Value()
	if err != nil {
		return err
	}
	messageKind, err := corev1.RowKind_ROW_KIND_MESSAGE.Value()
	if err != nil {
		return err
	}
	params := inboxFilters[req.Filter]
	params.DirectKind, params.SpaceKind = string(database.RoomTypeDM), string(database.RoomTypeSpace)
	params.NoStatus, params.MessageKind, params.Limit = noStatus.(string), messageKind.(string), int64(req.Limit)
	return Observe(ctx, s, func(ctx context.Context, q *coredb.Queries, now time.Time) ([]*corev1.InboxRow,
		time.Time, error) {
		inSpace := params
		if req.SpaceKey != "" {
			// A new state is a write to core.sqlite, so a list that reads it here is read again then.
			state, _, err := ReadHeldState(ctx, q)
			if err != nil {
				return nil, time.Time{}, err
			}
			if inSpace.SpaceKeys, err = listSpaceKeys(ctx, q, NewSpaces(state), req.SpaceKey); err != nil {
				return nil, time.Time{}, err
			}
			inSpace.InSpace = true
		}
		chats, err := q.ListInbox(ctx, inSpace)
		if err != nil {
			return nil, time.Time{}, err
		}
		rows := make([]*corev1.InboxRow, len(chats))
		var changes time.Time
		for i, chat := range chats {
			if rows[i], err = buildInboxRow(chat, networks, now); err != nil {
				return nil, time.Time{}, err
			}
			changes = pickEarlierChatChange(changes, findChatMuteEnd(chat.MutedUntil, now))
		}
		return rows, changes, nil
	}, corev1.NewObserveInboxResponse, send)
}

// listSpaceKeys returns, as a JSON array, the keys of the chats spaces puts in the Space keyed spaceKey: the form the
// queries take them in.
func listSpaceKeys(ctx context.Context, q *coredb.Queries, spaces Spaces, spaceKey string) (string, error) {
	keys, err := spaces.ListKeys(ctx, q, spaceKey)
	if err != nil {
		return "", err
	}
	if keys == nil {
		keys = []string{}
	}
	encoded, err := json.Marshal(keys)
	return string(encoded), err
}

// buildInboxRow returns a chat as the list draws it at now. Its title is the chat's own, which bridgev2 keeps as the
// source names it (a direct chat's as its person's), and its initials are the title's. Its preview names the sender in
// a group alone, and is its draft's text while the chat has a draft and a message; a chat with no message keeps its
// empty preview over its draft, which still sets its time. It is muted while its mute has not ended.
func buildInboxRow(chat coredb.ListInboxRow, networks map[string]string, now time.Time) (*corev1.InboxRow, error) {
	row := &corev1.InboxRow{Key: chat.Key, Title: chat.Title, Initials: deriveInitials(chat.Title), Avatar: chat.Avatar,
		AccountKey: canon.FormatAccountKey(chat.Network, chat.LoginID), NetworkName: networks[chat.Network],
		Kind: classifyChat(chat.Direct), Unread: uint32(chat.Unread), MarkedUnread: chat.MarkedUnread, Pinned: chat.Pinned,
		Archived: chat.Archived, Muted: !findChatMuteEnd(chat.MutedUntil, now).IsZero(),
		Preview: &corev1.InboxPreview{Preview: &corev1.InboxPreview_Empty_{Empty: &corev1.InboxPreview_Empty{}}}}
	if chat.ActivityTs > 0 {
		row.LastActivityAt = timestamppb.New(time.UnixMilli(chat.ActivityTs))
	}
	if !chat.HasMessage {
		return row, nil
	}
	if chat.Draft != "" {
		row.Preview.Preview = &corev1.InboxPreview_Draft_{Draft: &corev1.InboxPreview_Draft{Text: chat.Draft}}
		return row, nil
	}
	senderName := chat.SenderName
	if chat.Direct {
		senderName = ""
	}
	summary, err := buildSummary(senderName, chat.FromMe, chat.Text, chat.MediaJson, chat.Deleted)
	if err != nil {
		return nil, err
	}
	summary.Kind = chat.Kind
	row.Preview.Preview = &corev1.InboxPreview_Message_{Message: &corev1.InboxPreview_Message{Summary: summary,
		Status: chat.Status}}
	return row, nil
}

// archiveCountKey is the one key of the archive's count, which never changes while the archive is a view.
const archiveCountKey = "archive"

// ObserveInboxCounts streams the counts beside the chat list, as InboxService.ObserveInboxCounts does: one row for the
// archive, which is there with zeros while it holds no chat, then one for each Space the caller is in, in the order the
// server's state lists them, as a snapshot and then keyed changes as chats are archived, brought back, read or marked,
// as a chat receives a message, or as a new state assigns the chats.
func (s *Store) ObserveInboxCounts(ctx context.Context,
	send func(*corev1.ObserveInboxCountsResponse) error) error {
	return Observe(ctx, s, func(ctx context.Context, q *coredb.Queries, _ time.Time) ([]*corev1.InboxCount,
		time.Time, error) {
		archive, err := q.CountArchive(ctx, string(database.RoomTypeSpace))
		if err != nil {
			return nil, time.Time{}, err
		}
		counts := []*corev1.InboxCount{{Key: archiveCountKey,
			View:  &corev1.InboxView{View: &corev1.InboxView_Archive_{Archive: &corev1.InboxView_Archive{}}},
			Chats: uint32(archive.Chats), UnreadChats: uint32(archive.UnreadChats)}}
		state, _, err := ReadHeldState(ctx, q)
		if err != nil {
			return nil, time.Time{}, err
		}
		spaces := NewSpaces(state)
		for _, space := range spaces.ListSpaces() {
			count, err := countSpace(ctx, q, spaces, space)
			if err != nil {
				return nil, time.Time{}, err
			}
			counts = append(counts, count)
		}
		return counts, time.Time{}, nil
	}, corev1.NewObserveInboxCountsResponse, send)
}

// countSpace returns how many chats the Space holds and how many have something unread, as the Space's pill draws
// them: archived chats are in the archive's count alone.
func countSpace(ctx context.Context, q *coredb.Queries, spaces Spaces, space SpaceRef) (*corev1.InboxCount, error) {
	keys, err := listSpaceKeys(ctx, q, spaces, space.Key)
	if err != nil {
		return nil, err
	}
	held, err := q.CountSpace(ctx, coredb.CountSpaceParams{SpaceKind: string(database.RoomTypeSpace), SpaceKeys: keys})
	if err != nil {
		return nil, err
	}
	return &corev1.InboxCount{Key: space.Key,
		View: &corev1.InboxView{View: &corev1.InboxView_Space_{
			Space: &corev1.InboxView_Space{Name: space.Name}}},
		Chats: uint32(held.Chats), UnreadChats: uint32(held.UnreadChats)}, nil
}
