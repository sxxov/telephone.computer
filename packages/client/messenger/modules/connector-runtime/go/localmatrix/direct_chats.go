package localmatrix

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"maunium.net/go/mautrix/id"
)

// indexDirectChatPeers indexes the bridge's direct chats by the other person,
// which bridgev2 v0.31.0 leaves unindexed, so that a rename finds that
// person's chats without scanning every portal (on a Mac with 3,000 direct
// chats: 0.7 ms per rename on the single writer connection, 17 µs with the
// index). The bridge upgrades its tables before it starts this connector;
// IF NOT EXISTS makes later starts a no-op, and restores the index if a
// bridge upgrade rebuilt the table.
func (connector *Connector) indexDirectChatPeers(ctx context.Context) error {
	_, err := connector.store.db.ExecContext(ctx, `CREATE INDEX IF NOT EXISTS telephone_computer_portal_dm_peer
		ON portal (bridge_id, other_user_id) WHERE room_type = 'dm'`)
	if err != nil {
		return fmt.Errorf("index local direct chats: %w", err)
	}
	return nil
}

// directChatsWith finds the chat keys of one person's direct chats. CROSS
// JOIN keeps the portal index as the outer loop: SQLite on a device has no
// statistics, and would otherwise walk every chat of the network.
const directChatsWith = `SELECT c.chat_key FROM portal AS p
	CROSS JOIN local_chat AS c ON c.network = ? AND c.account_id = p.receiver
		AND c.portal_id = p.id AND c.receiver_id = p.receiver
	WHERE p.bridge_id = ? AND p.room_type = 'dm' AND p.other_user_id = ?`

// notifyDirectChatsWith hints each direct chat with the source user whose
// name or contact info the bridge just published. The read model titles a
// direct chat without its own name by that person (readmodel.chatName), so
// a rename reaches the chat list without a restart. What the title reads
// commits first: the local profile here, and whatsmeow's contact store
// before WhatsApp's rename events reach the bridge.
func (connector *Connector) notifyDirectChatsWith(ctx context.Context, user id.UserID) error {
	ghost, ok := connector.ParseGhostMXID(user)
	if !ok {
		return nil
	}
	rows, err := connector.store.db.QueryContext(ctx, directChatsWith, connector.network, BridgeID(connector.network), ghost)
	if err != nil {
		return fmt.Errorf("find direct chats of a renamed source user: %w", err)
	}
	var chatKeys []string
	for rows.Next() {
		var chatKey string
		if err := rows.Scan(&chatKey); err != nil {
			return errors.Join(fmt.Errorf("scan direct chat of a renamed source user: %w", err), rows.Close())
		}
		chatKeys = append(chatKeys, chatKey)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return fmt.Errorf("find direct chats of a renamed source user: %w", err)
	}
	for _, chatKey := range chatKeys {
		connector.store.notifyChange(LocalChange{ChatKey: chatKey})
	}
	return nil
}

// notifyRoom hints the chat of one local room, if it has one yet: a chat is
// listed from its first message on.
func (connector *Connector) notifyRoom(ctx context.Context, roomID id.RoomID) error {
	var chatKey string
	err := connector.store.db.QueryRowContext(ctx, `SELECT chat_key FROM local_chat WHERE room_id = ?`, roomID).Scan(&chatKey)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("find the chat of a changed room: %w", err)
	}
	connector.store.notifyChange(LocalChange{ChatKey: chatKey})
	return nil
}
