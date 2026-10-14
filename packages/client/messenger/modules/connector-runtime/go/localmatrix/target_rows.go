package localmatrix

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

// chatRowsBeforeSQL reads a chat's messages and edits backwards from a
// sequence, through local_event_chat_sequence (upgrade 012). Removals are not
// read: a removed message's rows carry `removed` instead.
const chatRowsBeforeSQL = `SELECT e.sequence, CASE WHEN e.revision_id IN ('', '0') THEN 1 ELSE 2 END AS kind,
	e.event_id, e.message_id, e.part_id, e.revision_id, e.sender_id, e.source_time,
	e.original_message_at, e.observed_at, e.text, e.reply_to_id, e.reply_to_part_id, e.media_handle,
	EXISTS (SELECT 1 FROM local_message_removal AS m
		WHERE m.network = e.network AND m.account_id = e.account_id AND m.portal_id = e.portal_id
			AND m.receiver_id = e.receiver_id AND m.message_id = e.message_id) AS removed
FROM local_event AS e
WHERE e.network = :network AND e.account_id = :account AND e.portal_id = :portal AND e.receiver_id = :account
	AND e.sequence <= :through
ORDER BY e.sequence DESC LIMIT :limit`

// ReadChatRowsBefore reads up to limit of one chat's message and edit rows
// with sequences at most through, newest first: the messages before a
// suggestion target (P3-06).
func ReadChatRowsBefore(ctx context.Context, db Queryer, chat ChatScope, through int64, limit int) ([]ChatRow, error) {
	if !validChatScope(chat) || through < 1 || limit < 1 || limit > MaxChatRows {
		return nil, errors.New("invalid local chat read")
	}
	rows, err := db.QueryContext(ctx, chatRowsBeforeSQL, sql.Named("network", chat.Network),
		sql.Named("account", chat.AccountID), sql.Named("portal", chat.PortalID),
		sql.Named("through", through), sql.Named("limit", limit))
	if err != nil {
		return nil, fmt.Errorf("read local chat observations: %w", err)
	}
	read := make([]ChatRow, 0, min(limit, 128))
	previous := through + 1
	for rows.Next() {
		row, err := scanChatRow(rows)
		if err == nil && row.Sequence >= previous {
			err = ErrChatRows
		}
		if err != nil {
			return nil, errors.Join(err, rows.Close())
		}
		read = append(read, row)
		previous = row.Sequence
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return nil, fmt.Errorf("read local chat observations: %w", err)
	}
	return read, nil
}
