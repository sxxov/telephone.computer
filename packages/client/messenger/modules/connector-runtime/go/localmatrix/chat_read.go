package localmatrix

import (
	"context"
	"fmt"
)

// MarkChatRead moves a chat's read position to its newest message, as opening
// a chat does in any chat app (C150): the chats list counts unread messages
// after this position. It reports whether the position moved; a chat the phone
// does not know, or one already read to its newest message, changes nothing.
// The app is told on a move, so the list shows the count at once.
func (store *Store) MarkChatRead(ctx context.Context, network, chatKey string) (bool, error) {
	result, err := store.db.ExecContext(ctx, `UPDATE local_room SET unread = 0, read_event_id = (
			SELECT e.event_id FROM local_event AS e JOIN local_chat AS c
				ON c.network = e.network AND c.account_id = e.account_id AND c.portal_id = e.portal_id AND c.receiver_id = e.receiver_id
			WHERE c.chat_key = ?1 AND c.network = ?2 AND e.revision_id IN ('', '0')
			ORDER BY e.sequence DESC LIMIT 1)
		WHERE room_id = (SELECT room_id FROM local_chat WHERE chat_key = ?1 AND network = ?2)
			AND (unread != 0 OR read_event_id IS NOT (
				SELECT e.event_id FROM local_event AS e JOIN local_chat AS c
					ON c.network = e.network AND c.account_id = e.account_id AND c.portal_id = e.portal_id AND c.receiver_id = e.receiver_id
				WHERE c.chat_key = ?1 AND c.network = ?2 AND e.revision_id IN ('', '0')
				ORDER BY e.sequence DESC LIMIT 1))`, chatKey, network)
	if err != nil {
		return false, fmt.Errorf("mark a chat read: %w", err)
	}
	moved, err := result.RowsAffected()
	if err != nil {
		return false, fmt.Errorf("mark a chat read: %w", err)
	}
	if moved > 0 {
		store.notifyChange(LocalChange{ChatKey: chatKey})
	}
	return moved > 0, nil
}
