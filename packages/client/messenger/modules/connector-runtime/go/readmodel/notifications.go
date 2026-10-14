package readmodel

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"telephone.computer/connector-runtime/localmatrix"
)

// NotificationQuery reads what one push notification pass shows (M0): the
// newest unread incoming messages observed after the previous pass.
type NotificationQuery struct {
	Network string
	// After is the highest local sequence the previous pass saw; only later
	// observations are read.
	After int64
	Limit int
}

// Notification is one incoming message to show in a notification. Its text
// stays on the device: it goes only to the OS notification (C61).
type Notification struct {
	Sequence int64
	ChatKey  string
	// ChatTitle and SenderName are the bridge's names; nil when unknown.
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
// range so a pass reads only what arrived since the previous one. Edits
// fold in as in the timeline.
const notifiable = `SELECT c.chat_key, p.name, p.room_type, g.name, ` + eventColumns + `
FROM local_event AS e
JOIN local_chat AS c ON c.network = e.network AND c.account_id = e.account_id
	AND c.portal_id = e.portal_id AND c.receiver_id = e.receiver_id
LEFT JOIN portal AS p ON p.bridge_id = ? AND p.id = e.portal_id AND p.receiver = e.receiver_id
LEFT JOIN ghost AS g ON g.bridge_id = ? AND g.id = e.sender_id
WHERE e.sequence > ? AND e.network = ? AND e.revision_id IN ('', '0') AND e.sender_id != e.account_id
	AND e.sequence > COALESCE((SELECT read.sequence FROM local_room AS room
		JOIN local_event AS read ON read.event_id = room.read_event_id WHERE room.room_id = c.room_id), 0)
ORDER BY e.sequence DESC LIMIT ?`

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
		bridgeID := localmatrix.BridgeID(query.Network)
		rows, err := txn.QueryContext(ctx, notifiable, bridgeID, bridgeID, query.After, query.Network, query.Limit+1)
		if err != nil {
			return fmt.Errorf("read notifiable messages: %w", err)
		}
		for rows.Next() {
			message, keep, err := scanNotification(rows)
			if err != nil {
				return errors.Join(fmt.Errorf("scan notifiable message: %w", err), rows.Close())
			}
			if keep {
				page.Messages = append(page.Messages, message)
			}
		}
		return errors.Join(rows.Err(), rows.Close())
	})
	if err != nil {
		return Notifications{}, err
	}
	if len(page.Messages) > query.Limit {
		page.Messages, page.More = page.Messages[:query.Limit], true
	}
	return page, nil
}

// scanNotification reads one row; false for a message the source removed.
func scanNotification(rows *sql.Rows) (Notification, bool, error) {
	var message Notification
	var title, roomType, sender sql.NullString
	event, err := scanEvent(prefixedRows{rows, []any{&message.ChatKey, &title, &roomType, &sender}})
	if err != nil || event.Removed {
		return Notification{}, false, err
	}
	message.Sequence, message.SenderID, message.SentAt = event.Sequence, event.SenderID, event.SentAt
	message.Text, message.Media = event.Text, event.Media != nil
	message.ChatTitle, message.SenderName = nullable(title.String), nullable(sender.String)
	message.Group = roomType.String != "dm"
	return message, true, nil
}

// prefixedRows scans leading columns into prefix, then the rest into dest.
type prefixedRows struct {
	rows   *sql.Rows
	prefix []any
}

func (row prefixedRows) Scan(dest ...any) error {
	return row.rows.Scan(append(row.prefix, dest...)...)
}
