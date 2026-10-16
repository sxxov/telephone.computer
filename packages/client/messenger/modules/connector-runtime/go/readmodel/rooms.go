package readmodel

import (
	"context"
	"database/sql"
	"fmt"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

// mutedRoom is the condition for a room `r` whose mute has not ended at the
// time bound to now (a placeholder). Times compare as SQLite julian days,
// because stored RFC 3339 text varies in its fraction.
func mutedRoom(now string) string {
	return `r.mute_until != '' AND julianday(r.mute_until) > julianday(` + now + `)`
}

// describeRoom fills a chat's room state: whether the source muted it, and,
// for a group, how many people have joined it. A chat whose room row does not
// exist (nothing was created for it yet) is not muted and has no members.
func describeRoom(ctx context.Context, txn *sql.Tx, now time.Time, row *chatRow) error {
	var members int64
	err := txn.QueryRowContext(ctx, `SELECT
			EXISTS (SELECT 1 FROM local_room AS r WHERE r.room_id = ?1 AND `+mutedRoom("?2")+`),
			CASE WHEN ?3 THEN (SELECT COUNT(*) FROM local_room_member AS m
				WHERE m.room_id = ?1 AND m.membership = 'join' AND m.user_id != ?4) ELSE 0 END`,
		row.identity.roomID, sqliteTime(now), row.chat.Group, string(localmatrix.BotUserID)).Scan(&row.chat.Muted, &members)
	if err != nil {
		return fmt.Errorf("read chat room state: %w", err)
	}
	if members > 0 {
		row.chat.Members = &members
	}
	return nil
}

// CountMutedChats counts the network's chats whose mute has not ended at now.
func CountMutedChats(ctx context.Context, db *sql.DB, network string, now time.Time) (int64, error) {
	if now.IsZero() {
		return 0, ErrInvalidQuery
	}
	var muted int64
	err := readTx(ctx, db, func(txn *sql.Tx) error {
		err := txn.QueryRowContext(ctx, `SELECT COUNT(*) FROM local_chat AS c
			JOIN local_room AS r ON r.room_id = c.room_id
			WHERE c.network = ? AND `+mutedRoom("?"), network, sqliteTime(now)).Scan(&muted)
		if err != nil {
			return fmt.Errorf("count muted chats: %w", err)
		}
		return nil
	})
	return muted, err
}
