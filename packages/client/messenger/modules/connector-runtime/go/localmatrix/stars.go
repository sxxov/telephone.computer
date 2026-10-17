package localmatrix

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
)

// Stars (M14): the messages the account starred on its source, kept by the
// message's own id and chat. They come from the source (a star made on the
// account's phone arrives as an app-state change) and from the account's own
// star in the app, which the source does not echo to this device.

// SetStar marks a message of one chat as starred, or not. Starring a starred
// message keeps its first time. It reports whether anything changed, and
// hints the chat so the app reads its stars again.
func (store *Store) SetStar(ctx context.Context, network, accountID, portalID, messageID string, starred bool, at time.Time) (bool, error) {
	if !validHistoryScope(network, accountID, portalID) || !validSendID(messageID) {
		return false, errors.New("invalid star scope")
	}
	var result interface{ RowsAffected() (int64, error) }
	var err error
	if starred {
		result, err = store.db.ExecContext(ctx, `INSERT OR IGNORE INTO local_star(network, account_id, portal_id, receiver_id, message_id, starred_at)
			VALUES (?, ?, ?, ?, ?, ?)`, network, accountID, portalID, accountID, messageID, at.UnixMilli())
	} else {
		result, err = store.db.ExecContext(ctx, `DELETE FROM local_star WHERE network = ? AND account_id = ? AND portal_id = ?
			AND receiver_id = ? AND message_id = ?`, network, accountID, portalID, accountID, messageID)
	}
	if err != nil {
		return false, fmt.Errorf("persist a star: %w", err)
	}
	changed, err := result.RowsAffected()
	if err != nil {
		return false, err
	}
	if changed > 0 {
		store.NotifyChat(network, accountID, portalID)
	}
	return changed > 0, nil
}

// likeEscaper escapes what LIKE reads as a pattern.
var likeEscaper = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

// SetStarByRawID stars or unstars the messages of the named chats whose source
// message id is rawID, which is how the source names a message (the bridge's
// ids are "chat:sender:id"). A source may name a direct chat by its number or
// by its hidden id, so more than one portal can be given. It returns how many
// messages it found on this phone.
func (store *Store) SetStarByRawID(ctx context.Context, network, accountID string, portalIDs []string, rawID string, starred bool, at time.Time) (int, error) {
	if !validHistoryScope(network, accountID, "-") || !validSendID(rawID) || len(portalIDs) == 0 {
		return 0, errors.New("invalid star scope")
	}
	type found struct{ portalID, messageID string }
	var messages []found
	for _, portalID := range portalIDs {
		rows, err := store.db.QueryContext(ctx, `SELECT DISTINCT message_id FROM local_event
			WHERE network = ? AND account_id = ? AND portal_id = ? AND receiver_id = ? AND revision_id IN ('', '0')
				AND message_id LIKE ? ESCAPE '\' LIMIT 4`,
			network, accountID, portalID, accountID, "%:"+likeEscaper.Replace(rawID))
		if err != nil {
			return 0, fmt.Errorf("find the message of a star: %w", err)
		}
		for rows.Next() {
			var messageID string
			if err := rows.Scan(&messageID); err != nil {
				_ = rows.Close()
				return 0, err
			}
			messages = append(messages, found{portalID, messageID})
		}
		if err := errors.Join(rows.Err(), rows.Close()); err != nil {
			return 0, err
		}
	}
	for _, message := range messages {
		if _, err := store.SetStar(ctx, network, accountID, message.portalID, message.messageID, starred, at); err != nil {
			return 0, err
		}
	}
	return len(messages), nil
}
