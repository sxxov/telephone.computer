package localmatrix

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

// ChatActivity is a chat's activity key: the source time and sequence of its
// newest ordinary message, in a fixed width so that text order is time order,
// or "" when it has none (or is not a chat the read model registered). It is the key the chat list orders by
// (readmodel/chats.go), read by one seek into the context time index.
func ChatActivity(ctx context.Context, db Queryer, key string) (string, error) {
	var activity string
	err := db.QueryRowContext(ctx, `SELECT COALESCE((SELECT t.source_time_order || '/' || printf('%019d', t.sequence)
			FROM local_context_time_index AS t JOIN local_event AS e ON e.sequence = t.sequence
			WHERE t.network = c.network AND t.account_id = c.account_id AND t.portal_id = c.portal_id
				AND t.receiver_id = c.receiver_id AND t.valid = 1 AND e.revision_id IN ('', '0')
			ORDER BY t.source_time_order DESC, t.sequence DESC LIMIT 1), '')
		FROM local_chat AS c WHERE c.chat_key = ?`, key).Scan(&activity)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("read local chat activity: %w", err)
	}
	return activity, nil
}
