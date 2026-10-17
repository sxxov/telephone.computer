package readmodel

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

// Receipt is one person's receipt of a message and when it arrived.
type Receipt struct {
	UserID string
	At     time.Time
}

// Receipts is the people of one kind of receipt: the first Limit of them, the
// earliest first, and how many there are in all.
type Receipts struct {
	Total  int64
	People []Receipt
}

// MessageInfoQuery reads who has read and who has been delivered one message.
type MessageInfoQuery struct {
	Network   string
	ChatKey   string
	MessageID string
	// Limit bounds each of the two lists.
	Limit int
}

// MessageInfo is what the sources told of one message of the linked account.
// Only the account's own messages have receipts, so `Mine` is false for
// another person's and the lists are empty.
type MessageInfo struct {
	Found     bool
	Mine      bool
	SentAt    time.Time
	Read      Receipts
	Delivered Receipts
}

// ReadMessageInfo reads a message's receipts: the people whose read mark has
// reached the message (a person read up to it or beyond), and the people it was
// delivered to. A chat the phone does not know, or a message not in it, is not found.
func ReadMessageInfo(ctx context.Context, db *sql.DB, query MessageInfoQuery) (MessageInfo, error) {
	if query.Limit < 1 || query.MessageID == "" {
		return MessageInfo{}, ErrInvalidQuery
	}
	var info MessageInfo
	err := readTx(ctx, db, func(txn *sql.Tx) error {
		chat, found, err := readChat(ctx, txn, query.Network, query.ChatKey)
		if err != nil || !found {
			return err
		}
		// The account's own message is one the bridge sent as the account (the
		// double puppet): the source names the account's own id in more than one way.
		var sentAt string
		var mine bool
		err = txn.QueryRowContext(ctx, `SELECT e.source_time, EXISTS (SELECT 1 FROM message AS m
				WHERE m.bridge_id = ? AND m.room_receiver = e.receiver_id AND m.id = e.message_id AND m.sender_mxid = ?)
			FROM local_event AS e
			WHERE e.network = ? AND e.account_id = ? AND e.portal_id = ? AND e.receiver_id = ? AND e.message_id = ?
				AND e.revision_id IN ('', '0') ORDER BY e.sequence LIMIT 1`,
			string(localmatrix.BridgeID(query.Network)), string(localmatrix.OwnerID),
			query.Network, chat.accountID, chat.portalID, chat.receiverID, query.MessageID).Scan(&sentAt, &mine)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil {
			return fmt.Errorf("read the message of a message info: %w", err)
		}
		sent, err := time.Parse(time.RFC3339Nano, sentAt)
		if err != nil {
			return fmt.Errorf("read a message's time: %w", err)
		}
		info.Found, info.SentAt, info.Mine = true, sent, mine
		if !info.Mine {
			return nil
		}
		if info.Read, err = readReaders(ctx, txn, chat, sent, query.Limit); err != nil {
			return err
		}
		info.Delivered, err = readDelivered(ctx, txn, chat, query)
		return err
	})
	return info, err
}

func readReaders(ctx context.Context, txn *sql.Tx, chat chatIdentity, sent time.Time, limit int) (Receipts, error) {
	var receipts Receipts
	err := txn.QueryRowContext(ctx, `SELECT COUNT(*) FROM local_read_marker WHERE room_id = ? AND user_id != ? AND read_up_to >= ?`,
		chat.roomID, string(localmatrix.OwnerID), sent.UnixMilli()).Scan(&receipts.Total)
	if err != nil {
		return receipts, fmt.Errorf("count a message's readers: %w", err)
	}
	rows, err := txn.QueryContext(ctx, `SELECT user_id, read_at FROM local_read_marker
		WHERE room_id = ? AND user_id != ? AND read_up_to >= ? ORDER BY read_at, user_id LIMIT ?`,
		chat.roomID, string(localmatrix.OwnerID), sent.UnixMilli(), limit)
	if err != nil {
		return receipts, fmt.Errorf("read a message's readers: %w", err)
	}
	receipts.People, err = scanReceipts(rows)
	return receipts, err
}

func readDelivered(ctx context.Context, txn *sql.Tx, chat chatIdentity, query MessageInfoQuery) (Receipts, error) {
	const parts = `SELECT event_id FROM local_event WHERE network = ? AND account_id = ? AND portal_id = ? AND receiver_id = ?
		AND message_id = ? AND revision_id IN ('', '0')`
	args := []any{query.Network, chat.accountID, chat.portalID, chat.receiverID, query.MessageID}
	var receipts Receipts
	err := txn.QueryRowContext(ctx, `SELECT COUNT(DISTINCT user_id) FROM local_delivery WHERE room_id = ? AND event_id IN (`+parts+`)`,
		append([]any{chat.roomID}, args...)...).Scan(&receipts.Total)
	if err != nil {
		return receipts, fmt.Errorf("count a message's deliveries: %w", err)
	}
	rows, err := txn.QueryContext(ctx, `SELECT user_id, MIN(delivered_at) FROM local_delivery
		WHERE room_id = ? AND event_id IN (`+parts+`) GROUP BY user_id ORDER BY MIN(delivered_at), user_id LIMIT ?`,
		append(append([]any{chat.roomID}, args...), query.Limit)...)
	if err != nil {
		return receipts, fmt.Errorf("read a message's deliveries: %w", err)
	}
	receipts.People, err = scanReceipts(rows)
	return receipts, err
}

// scanReceipts reads (Matrix user, milliseconds) rows into the source users of
// the ghosts among them.
func scanReceipts(rows *sql.Rows) ([]Receipt, error) {
	people := []Receipt{}
	for rows.Next() {
		var mxid string
		var at int64
		if err := rows.Scan(&mxid, &at); err != nil {
			return nil, errors.Join(fmt.Errorf("scan a receipt: %w", err), rows.Close())
		}
		if user, ok := localmatrix.GhostUserID(mxid); ok {
			people = append(people, Receipt{UserID: string(user), At: time.UnixMilli(at).UTC()})
		}
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return nil, fmt.Errorf("read receipts: %w", err)
	}
	return people, nil
}
