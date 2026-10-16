package readmodel

import (
	"context"
	"database/sql"
	"strings"
)

// MessagesQuery looks up messages of one chat by their source message ids.
type MessagesQuery struct {
	Network    string
	ChatKey    string
	MessageIDs []string
}

// Messages is the newest part of each looked-up message that is in the chat,
// newest first. Ids the chat has no message for, and a chat key the device
// does not know, are absent.
type Messages struct {
	Events []Event
}

// ReadMessages looks messages up by id: one seek into local_event's message
// index for each id, so a lookup costs the ids named, not the chat's length.
func ReadMessages(ctx context.Context, db *sql.DB, query MessagesQuery) (Messages, error) {
	if len(query.MessageIDs) < 1 {
		return Messages{}, ErrInvalidQuery
	}
	var found Messages
	err := readTx(ctx, db, func(txn *sql.Tx) error {
		chat, ok, err := readChat(ctx, txn, query.Network, query.ChatKey)
		if err != nil || !ok {
			return err
		}
		args := []any{query.Network, chat.accountID, chat.portalID, chat.receiverID}
		for _, id := range query.MessageIDs {
			args = append(args, id)
		}
		found.Events, err = readEvents(ctx, txn, `SELECT `+eventColumns+` FROM local_event AS e
			WHERE e.network = ? AND e.account_id = ? AND e.portal_id = ? AND e.receiver_id = ?
				AND e.message_id IN (?`+strings.Repeat(", ?", len(query.MessageIDs)-1)+`)
				AND e.revision_id IN ('', '0')
				AND e.sequence = (SELECT MAX(p.sequence) FROM local_event AS p
					WHERE p.network = e.network AND p.account_id = e.account_id AND p.portal_id = e.portal_id
						AND p.receiver_id = e.receiver_id AND p.message_id = e.message_id AND p.revision_id IN ('', '0'))
			ORDER BY e.sequence DESC`, args...)
		return err
	})
	if err != nil {
		return Messages{}, err
	}
	return found, nil
}
