package store

import (
	"context"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"
	"maunium.net/go/mautrix/bridgev2/database"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
)

// inboxLimit is how many chats the list holds; the request has no paging, so a chat past it is not listed. It is as
// many chats as a heavy WhatsApp user keeps, and few enough that reading them again on each commit, on a WAL reader
// and off the screen's thread, takes 3.4 ms on a Mac (BenchmarkInboxOfManyChats), so a few times that on a phone.
const inboxLimit = 1000

// inboxFilters is how each filter picks the list's chats. An unset filter, the field's default, picks every chat that
// is not archived, as INBOX_FILTER_ALL does.
var inboxFilters = map[corev1.InboxFilter]coredb.ListInboxParams{
	corev1.InboxFilter_INBOX_FILTER_UNREAD:   {UnreadOnly: true},
	corev1.InboxFilter_INBOX_FILTER_GROUPS:   {GroupsOnly: true},
	corev1.InboxFilter_INBOX_FILTER_ARCHIVED: {Archived: true},
}

// ObserveInbox streams the chat list req's filter picks, as InboxService.ObserveInbox does: up to inboxLimit chats of
// every account, the pinned first by their rank and then the rest by last activity, as a snapshot and then keyed
// changes. networks names each network by its id (account.network), as its connector names it, for the badge. A
// chat's timed mute ends by the clock, so the list changes then with no write.
func (s *Store) ObserveInbox(ctx context.Context, req *corev1.ObserveInboxRequest, networks map[string]string,
	send func(*corev1.ObserveInboxResponse) error) error {
	noStatus, err := corev1.MessageStatus_MESSAGE_STATUS_UNKNOWN.Value()
	if err != nil {
		return err
	}
	params := inboxFilters[req.Filter]
	params.DirectKind, params.SpaceKind = string(database.RoomTypeDM), string(database.RoomTypeSpace)
	params.NoStatus, params.Limit = noStatus.(string), inboxLimit
	return Observe(ctx, s, func(ctx context.Context, q *coredb.Queries, now time.Time) ([]*corev1.InboxRow,
		time.Time, error) {
		chats, err := q.ListInbox(ctx, params)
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

// buildInboxRow returns a chat as the list draws it at now. Its title is the chat's own, which bridgev2 keeps as the
// source names it (a direct chat's as its person's), and its initials are the title's. Its preview names the sender in
// a group alone. It is muted while its mute has not ended.
func buildInboxRow(chat coredb.ListInboxRow, networks map[string]string, now time.Time) (*corev1.InboxRow, error) {
	row := &corev1.InboxRow{Key: chat.Key, Title: chat.Title, Initials: deriveInitials(chat.Title), Avatar: chat.Avatar,
		AccountKey: canon.FormatAccountKey(chat.Network, chat.LoginID), NetworkName: networks[chat.Network],
		Kind: classifyChat(chat.Direct), Unread: uint32(chat.Unread), MarkedUnread: chat.MarkedUnread, Pinned: chat.Pinned,
		Archived: chat.Archived, Muted: !findChatMuteEnd(chat.MutedUntil, now).IsZero(),
		Preview: &corev1.InboxPreview{Preview: &corev1.InboxPreview_Empty_{Empty: &corev1.InboxPreview_Empty{}}}}
	if chat.SortTs > 0 {
		row.LastActivityAt = timestamppb.New(time.UnixMilli(chat.SortTs))
	}
	if !chat.HasMessage {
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
	row.Preview.Preview = &corev1.InboxPreview_Message_{Message: &corev1.InboxPreview_Message{Summary: summary,
		Status: chat.Status}}
	return row, nil
}
