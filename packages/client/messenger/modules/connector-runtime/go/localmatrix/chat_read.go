package localmatrix

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

// ChatRead is what marking a chat read found: whether the read position moved,
// and the source ids of the messages from others it had not covered, newest
// first, so the source can be told they were read.
type ChatRead struct {
	Moved  bool
	Unread []string
	// AccountID and PortalID name the chat; empty for a chat the phone does not know.
	AccountID, PortalID string
}

// MarkChatRead moves a chat's read position to its newest message, as opening
// a chat does in any chat app (C150): the chats list counts unread messages
// after this position. It reports whether the position moved and which of the
// others' messages (at most `limit`, newest first) it newly covered; a chat the
// phone does not know, or one already read to its newest message, changes
// nothing. The app is told on a move, so the list shows the count at once.
func (store *Store) MarkChatRead(ctx context.Context, network, chatKey string, limit int) (ChatRead, error) {
	var read ChatRead
	txn, err := store.db.BeginTx(ctx, nil)
	if err != nil {
		return read, fmt.Errorf("mark a chat read: %w", err)
	}
	defer txn.Rollback()
	var accountID, portalID, receiverID, roomID string
	err = txn.QueryRowContext(ctx, `SELECT account_id, portal_id, receiver_id, room_id FROM local_chat WHERE chat_key = ? AND network = ?`,
		chatKey, network).Scan(&accountID, &portalID, &receiverID, &roomID)
	if errors.Is(err, sql.ErrNoRows) {
		return read, nil
	}
	if err != nil {
		return read, fmt.Errorf("mark a chat read: %w", err)
	}
	read.AccountID, read.PortalID = accountID, portalID
	// The messages the chat list counts unread (readmodel.describeChat), newest first.
	rows, err := txn.QueryContext(ctx, `SELECT e.message_id FROM local_event AS e
		WHERE e.network = ?1 AND e.account_id = ?2 AND e.portal_id = ?3 AND e.receiver_id = ?4
			AND e.sequence > COALESCE((SELECT read.sequence FROM local_room AS room
				JOIN local_event AS read ON read.event_id = room.read_event_id WHERE room.room_id = ?5), 0)
			AND julianday(e.source_time) >= COALESCE((SELECT julianday(read.source_time) FROM local_room AS room
				JOIN local_event AS read ON read.event_id = room.read_event_id WHERE room.room_id = ?5), 0)
			AND e.revision_id IN ('', '0') AND e.sender_id != e.account_id
			AND NOT EXISTS (SELECT 1 FROM local_message_removal AS m
				WHERE m.network = e.network AND m.account_id = e.account_id AND m.portal_id = e.portal_id
					AND m.receiver_id = e.receiver_id AND m.message_id = e.message_id)
		ORDER BY e.sequence DESC LIMIT ?6`, network, accountID, portalID, receiverID, roomID, limit)
	if err != nil {
		return read, fmt.Errorf("find the messages a chat has not read: %w", err)
	}
	for rows.Next() {
		var messageID string
		if err := rows.Scan(&messageID); err != nil {
			return read, errors.Join(fmt.Errorf("scan a message a chat has not read: %w", err), rows.Close())
		}
		read.Unread = append(read.Unread, messageID)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return read, fmt.Errorf("find the messages a chat has not read: %w", err)
	}
	newest := `(SELECT e.event_id FROM local_event AS e WHERE e.network = ?2 AND e.account_id = ?3 AND e.portal_id = ?4
		AND e.receiver_id = ?5 AND e.revision_id IN ('', '0') ORDER BY e.sequence DESC LIMIT 1)`
	result, err := txn.ExecContext(ctx, `UPDATE local_room SET unread = 0, read_event_id = `+newest+`
		WHERE room_id = ?1 AND (unread != 0 OR read_event_id IS NOT `+newest+`)`, roomID, network, accountID, portalID, receiverID)
	if err != nil {
		return read, fmt.Errorf("mark a chat read: %w", err)
	}
	moved, err := result.RowsAffected()
	if err != nil {
		return read, fmt.Errorf("mark a chat read: %w", err)
	}
	if err := txn.Commit(); err != nil {
		return read, fmt.Errorf("mark a chat read: %w", err)
	}
	read.Moved = moved > 0
	if read.Moved {
		store.notifyChange(LocalChange{ChatKey: chatKey})
	}
	return read, nil
}

// ReadQuoteText is what a reply to a message quotes of it: the message's
// current text, with its latest edit, up to `limit` characters; empty for a
// message with no text, such as a photo without a caption.
func (store *Store) ReadQuoteText(ctx context.Context, network, account, portal, messageID, part string, limit int) (string, error) {
	var text string
	err := store.db.QueryRowContext(ctx, `SELECT text FROM local_event
		WHERE network = ? AND account_id = ? AND portal_id = ? AND receiver_id = ? AND message_id = ? AND part_id = ?
		ORDER BY sequence DESC LIMIT 1`, network, account, portal, account, messageID, part).Scan(&text)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("read the text a reply quotes: %w", err)
	}
	if runes := []rune(text); len(runes) > limit {
		text = string(runes[:limit])
	}
	return text, nil
}
