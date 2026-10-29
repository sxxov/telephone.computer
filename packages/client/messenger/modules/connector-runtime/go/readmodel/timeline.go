package readmodel

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
)

// TimelineQuery reads one chat's messages before a sequence, newest first.
type TimelineQuery struct {
	Network string
	ChatKey string
	// Before is exclusive; zero reads from the newest message.
	Before int64
	Limit  int
}

// Timeline is one page of a chat's messages. More reports that older
// messages remain after the last one returned.
type Timeline struct {
	Found  bool
	Events []Event
	More   bool
}

type chatIdentity struct {
	accountID, portalID, receiverID, roomID string
}

func readChat(ctx context.Context, txn *sql.Tx, network, chatKey string) (chatIdentity, bool, error) {
	var chat chatIdentity
	err := txn.QueryRowContext(ctx, `SELECT account_id, portal_id, receiver_id, room_id FROM local_chat
		WHERE chat_key = ? AND network = ?`, chatKey, network).Scan(&chat.accountID, &chat.portalID, &chat.receiverID, &chat.roomID)
	if errors.Is(err, sql.ErrNoRows) {
		return chat, false, nil
	}
	if err != nil {
		return chat, false, fmt.Errorf("read local chat: %w", err)
	}
	return chat, true, nil
}

// ReadTimeline pages one chat in observation order through
// local_event_chat_sequence. Edits fold into the message they change.
func ReadTimeline(ctx context.Context, db *sql.DB, query TimelineQuery) (Timeline, error) {
	if query.Limit < 1 || query.Before < 0 {
		return Timeline{}, ErrInvalidQuery
	}
	before := query.Before
	if before == 0 {
		before = math.MaxInt64
	}
	var page Timeline
	err := readTx(ctx, db, func(txn *sql.Tx) error {
		chat, found, err := readChat(ctx, txn, query.Network, query.ChatKey)
		if err != nil || !found {
			return err
		}
		page.Found = true
		page.Events, err = readEvents(ctx, txn, `SELECT `+eventColumns+` FROM local_event AS e
			WHERE e.network = ? AND e.account_id = ? AND e.portal_id = ? AND e.receiver_id = ?
				AND e.sequence < ? AND e.revision_id IN ('', '0')
			ORDER BY e.sequence DESC LIMIT ?`,
			query.Network, chat.accountID, chat.portalID, chat.receiverID, before, query.Limit+1)
		if err != nil {
			return err
		}
		return attachStatus(ctx, txn, chat.roomID, page.Events)
	})
	if err != nil {
		return Timeline{}, err
	}
	if len(page.Events) > query.Limit {
		page.Events, page.More = page.Events[:query.Limit], true
	}
	return page, nil
}

func readEvents(ctx context.Context, txn *sql.Tx, query string, args ...any) ([]Event, error) {
	rows, err := txn.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("read local timeline: %w", err)
	}
	events := []Event{}
	for rows.Next() {
		event, err := scanEvent(rows)
		if err != nil {
			return nil, errors.Join(fmt.Errorf("scan local timeline: %w", err), rows.Close())
		}
		events = append(events, event)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return nil, fmt.Errorf("read local timeline: %w", err)
	}
	return events, nil
}
