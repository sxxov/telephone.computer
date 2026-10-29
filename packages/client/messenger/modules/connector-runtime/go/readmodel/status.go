package readmodel

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

// What the source has told of one of the account's own messages (C150): that
// it went (sent), that it reached the person (delivered) or that the person
// read it (read), as WhatsApp's ticks say. A message that is not the account's
// own, and a removed one, has none.
const (
	StatusSent      = "sent"
	StatusDelivered = "delivered"
	StatusRead      = "read"
)

// receiptState is what the room knows of the others' receipts, read once for a
// page of messages.
type receiptState struct {
	// others is how many people besides the account are in the room, at least one.
	others int64
	// readUpTo is the source time, in milliseconds, each other person's read mark has reached.
	readUpTo []int64
}

func readReceiptState(ctx context.Context, txn *sql.Tx, roomID string) (receiptState, error) {
	state := receiptState{}
	err := txn.QueryRowContext(ctx, `SELECT COUNT(*) FROM local_room_member
		WHERE room_id = ? AND membership = 'join' AND user_id != ? AND user_id != ?`,
		roomID, string(localmatrix.OwnerID), string(localmatrix.BotUserID)).Scan(&state.others)
	if err != nil {
		return state, fmt.Errorf("count the people of a room: %w", err)
	}
	state.others = max(state.others, 1)
	rows, err := txn.QueryContext(ctx, `SELECT read_up_to FROM local_read_marker WHERE room_id = ? AND user_id != ?`,
		roomID, string(localmatrix.OwnerID))
	if err != nil {
		return state, fmt.Errorf("read a room's read marks: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var upTo int64
		if err := rows.Scan(&upTo); err != nil {
			return state, fmt.Errorf("scan a read mark: %w", err)
		}
		state.readUpTo = append(state.readUpTo, upTo)
	}
	return state, rows.Err()
}

// readBy counts the people whose read mark has reached a message sent at sent.
func (state receiptState) readBy(sent int64) int64 {
	var count int64
	for _, upTo := range state.readUpTo {
		if upTo >= sent {
			count++
		}
	}
	return count
}

// attachStatus gives the account's own messages of one room their status. A
// direct chat's message is read when its person has read up to it, and
// delivered when the source said it reached them; a group has no delivery
// receipts, so a group message is delivered once anyone has read it, and read
// once everyone has (as WhatsApp's blue ticks).
func attachStatus(ctx context.Context, txn *sql.Tx, roomID string, events []Event) error {
	var own []int
	for index := range events {
		if events[index].FromMe && !events[index].Removed {
			own = append(own, index)
		}
	}
	if len(own) == 0 {
		return nil
	}
	state, err := readReceiptState(ctx, txn, roomID)
	if err != nil {
		return err
	}
	delivered, err := deliveredEvents(ctx, txn, roomID, events, own)
	if err != nil {
		return err
	}
	for _, index := range own {
		event := &events[index]
		event.Status = StatusSent
		sent, err := time.Parse(time.RFC3339Nano, event.SentAt)
		if err != nil {
			continue
		}
		readers := state.readBy(sent.UnixMilli())
		switch {
		case readers >= state.others:
			event.Status = StatusRead
		case readers > 0 || delivered[event.eventID]:
			event.Status = StatusDelivered
		}
	}
	return nil
}

// deliveredEvents names which of the listed messages the source has told reached someone.
func deliveredEvents(ctx context.Context, txn *sql.Tx, roomID string, events []Event, own []int) (map[string]bool, error) {
	args := []any{roomID}
	for _, index := range own {
		args = append(args, events[index].eventID)
	}
	rows, err := txn.QueryContext(ctx, `SELECT DISTINCT event_id FROM local_delivery
		WHERE room_id = ? AND event_id IN (?`+strings.Repeat(", ?", len(own)-1)+`)`, args...)
	if err != nil {
		return nil, fmt.Errorf("read a page's delivery receipts: %w", err)
	}
	defer rows.Close()
	delivered := map[string]bool{}
	for rows.Next() {
		var eventID string
		if err := rows.Scan(&eventID); err != nil {
			return nil, fmt.Errorf("scan a delivery receipt: %w", err)
		}
		delivered[eventID] = true
	}
	return delivered, rows.Err()
}
