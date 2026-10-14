package readmodel

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

// NotificationQuery reads what one notification pass shows (M0, M4b): the
// newest unread incoming messages observed after the previous pass.
type NotificationQuery struct {
	Network string
	// After is the highest local sequence the previous pass saw; only later
	// observations are read.
	After int64
	// NotBefore drops messages the source sent before it, to the second: the
	// time the device armed its notification cursor. Each WhatsApp account's
	// link time bounds its own messages too, so the history a source hands
	// over after pairing is never news. Zero keeps every message.
	NotBefore time.Time
	// Now is when the pass reads; a chat muted past it is left out.
	Now   time.Time
	Limit int
}

// Notification is one incoming message to show in a notification. Its text
// stays on the device: it goes only to the OS notification (C61).
type Notification struct {
	Sequence int64
	ChatKey  string
	// ChatTitle is a group's name, or a direct chat's title by the other
	// person (PersonLabel); SenderName labels the sender. Each is nil when
	// unknown.
	ChatTitle  *string
	SenderName *string
	SenderID   string
	// Group is false only for a direct chat.
	Group  bool
	SentAt string
	Text   string
	Media  bool
}

// Notifications are the newest notifiable messages, newest first. More
// reports that older notifiable messages were left out by the limit. Last is
// the highest local sequence when the pass read, the next pass's After.
type Notifications struct {
	Messages []Notification
	More     bool
	Last     int64
}

// notifiable selects incoming ordinary messages after a sequence that the
// owner has not read and the source has not removed, by the primary key's
// range so a pass reads only what arrived since the previous one. Messages
// sent before the cursor was armed, or before their account was linked, are
// history; muted chats stay quiet. Times compare as SQLite julian days, to
// the second, because stored RFC 3339 text varies in its fraction. Edits fold
// in as in the timeline.
const notifiable = `SELECT c.chat_key, p.name, p.room_type,
	CASE WHEN p.room_type = 'dm' AND NOT p.name_is_custom THEN COALESCE(p.other_user_id, '') ELSE '' END,
	` + eventColumns + `
FROM local_event AS e
JOIN local_chat AS c ON c.network = e.network AND c.account_id = e.account_id
	AND c.portal_id = e.portal_id AND c.receiver_id = e.receiver_id
LEFT JOIN portal AS p ON p.bridge_id = ? AND p.id = e.portal_id AND p.receiver = e.receiver_id
WHERE e.sequence > ? AND e.network = ? AND e.revision_id IN ('', '0') AND e.sender_id != e.account_id
	AND e.sequence > COALESCE((SELECT read.sequence FROM local_room AS room
		JOIN local_event AS read ON read.event_id = room.read_event_id WHERE room.room_id = c.room_id), 0)
	AND julianday(e.source_time) >= MAX(julianday(?), COALESCE((SELECT
		julianday(strftime('%Y-%m-%d %H:%M:%S', lineage.recorded_at)) FROM local_account_lineage AS lineage
		WHERE lineage.epoch = e.link_epoch), 0))
	AND NOT EXISTS (SELECT 1 FROM local_room AS muted WHERE muted.room_id = c.room_id
		AND muted.mute_until != '' AND julianday(muted.mute_until) > julianday(?))
ORDER BY e.sequence DESC LIMIT ?`

// sqliteTime is a time as SQLite's date functions read it, in UTC.
func sqliteTime(at time.Time) string {
	return at.UTC().Format("2006-01-02 15:04:05.000")
}

// ReadNotifications reads one pass in one read transaction, so Last covers
// exactly the messages the pass considered.
func ReadNotifications(ctx context.Context, db *sql.DB, query NotificationQuery) (Notifications, error) {
	if query.Limit < 1 || query.After < 0 {
		return Notifications{}, ErrInvalidQuery
	}
	var page Notifications
	err := readTx(ctx, db, func(txn *sql.Tx) error {
		if err := txn.QueryRowContext(ctx, `SELECT COALESCE(MAX(sequence), 0) FROM local_event`).Scan(&page.Last); err != nil {
			return fmt.Errorf("read newest local sequence: %w", err)
		}
		rows, err := txn.QueryContext(ctx, notifiable, localmatrix.BridgeID(query.Network), query.After, query.Network,
			sqliteTime(query.NotBefore.Truncate(time.Second)), sqliteTime(query.Now), query.Limit+1)
		if err != nil {
			return fmt.Errorf("read notifiable messages: %w", err)
		}
		var peers []string
		for rows.Next() {
			message, peer, keep, err := scanNotification(rows)
			if err != nil {
				return errors.Join(fmt.Errorf("scan notifiable message: %w", err), rows.Close())
			}
			if keep {
				page.Messages, peers = append(page.Messages, message), append(peers, peer)
			}
		}
		if err := errors.Join(rows.Err(), rows.Close()); err != nil {
			return fmt.Errorf("read notifiable messages: %w", err)
		}
		return labelNotifications(ctx, txn, query.Network, page.Messages, peers)
	})
	if err != nil {
		return Notifications{}, err
	}
	if len(page.Messages) > query.Limit {
		page.Messages, page.More = page.Messages[:query.Limit], true
	}
	return page, nil
}

// scanNotification reads one row and the other person of its direct chat;
// false for a message the source removed.
func scanNotification(rows *sql.Rows) (Notification, string, bool, error) {
	var message Notification
	var title, roomType, peer sql.NullString
	event, err := scanEvent(prefixedRows{rows, []any{&message.ChatKey, &title, &roomType, &peer}})
	if err != nil || event.Removed {
		return Notification{}, "", false, err
	}
	message.Sequence, message.SenderID, message.SentAt = event.Sequence, event.SenderID, event.SentAt
	message.Text, message.Media = event.Text, event.Media != nil
	message.ChatTitle = nullable(title.String)
	message.Group = roomType.String != "dm"
	return message, peer.String, true, nil
}

// labelNotifications names each message's sender, when the bridge knows
// them, and titles direct chats by the other person, in one profile read.
func labelNotifications(ctx context.Context, txn *sql.Tx, network string, messages []Notification, peers []string) error {
	refs := make([]string, 0, 2*len(messages))
	seen := map[string]bool{}
	for index, message := range messages {
		for _, ref := range []string{message.SenderID, peers[index]} {
			if ref != "" && !seen[ref] {
				seen[ref], refs = true, append(refs, ref)
			}
		}
	}
	if len(refs) == 0 {
		return nil
	}
	profiles, err := readProfiles(ctx, txn, network, refs)
	if err != nil {
		return err
	}
	for index := range messages {
		message := &messages[index]
		if profile, known := profiles[message.SenderID]; known {
			message.SenderName = nullable(PersonLabel(message.SenderID, profile).Text)
		}
		if peer := peers[index]; peer != "" {
			message.ChatTitle = nullable(PersonLabel(peer, profiles[peer]).Text)
		}
	}
	return nil
}

// prefixedRows scans leading columns into prefix, then the rest into dest.
type prefixedRows struct {
	rows   *sql.Rows
	prefix []any
}

func (row prefixedRows) Scan(dest ...any) error {
	return row.rows.Scan(append(row.prefix, dest...)...)
}
