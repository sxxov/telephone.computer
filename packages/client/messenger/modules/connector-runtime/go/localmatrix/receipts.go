package localmatrix

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/id"
)

// Receipts (M14): what the sources tell us of other people's reading and of a
// direct chat's person having a message. The bridge reports a person's read
// receipt as that person's read of a room up to a message, and a delivery
// receipt as a message status naming who it was delivered to; the account's
// own reads still set the room's read position. Nothing here carries message
// content: ids and times.

// recordRead notes that a person read a room up to a message. A person's mark
// only moves forward, and it is the message's source time that counts, so a
// receipt that arrives late, or for an older message, changes nothing.
func (connector *Connector) recordRead(ctx context.Context, roomID id.RoomID, user id.UserID, eventID id.EventID, at time.Time) error {
	upTo := at
	var sourceTime string
	err := connector.store.db.QueryRowContext(ctx, `SELECT source_time FROM local_event WHERE event_id = ? AND network = ?`,
		eventID, connector.network).Scan(&sourceTime)
	switch {
	case err == nil:
		if parsed, parseErr := time.Parse(time.RFC3339Nano, sourceTime); parseErr == nil {
			upTo = parsed
		}
	case !errors.Is(err, sql.ErrNoRows):
		return fmt.Errorf("read the message a read receipt names: %w", err)
	}
	_, err = connector.store.db.ExecContext(ctx, `INSERT INTO local_read_marker(room_id, user_id, event_id, read_up_to, read_at)
		VALUES (?, ?, ?, ?, ?)
		ON CONFLICT(room_id, user_id) DO UPDATE SET event_id = excluded.event_id,
			read_up_to = excluded.read_up_to, read_at = excluded.read_at
		WHERE excluded.read_up_to > local_read_marker.read_up_to`,
		roomID, user, eventID, upTo.UnixMilli(), at.UnixMilli())
	if err != nil {
		return fmt.Errorf("persist a read receipt: %w", err)
	}
	return connector.notifyRoom(ctx, roomID)
}

// recordDelivery notes that a message reached the people a delivery status
// names; the status carries no time, so it is the time it arrived.
func (connector *Connector) recordDelivery(ctx context.Context, roomID id.RoomID, eventID id.EventID, people []id.UserID) error {
	now := time.Now().UnixMilli()
	for _, person := range people {
		_, err := connector.store.db.ExecContext(ctx, `INSERT OR IGNORE INTO local_delivery(room_id, event_id, user_id, delivered_at)
			VALUES (?, ?, ?, ?)`, roomID, eventID, person, now)
		if err != nil {
			return fmt.Errorf("persist a delivery receipt: %w", err)
		}
	}
	if err := connector.notifyRoom(ctx, roomID); err != nil {
		return err
	}
	if len(people) > 0 {
		connector.delivered.receipts.Add(1)
	}
	return nil
}

// deliveredTo is the people of a message status that is a delivery receipt.
func deliveredTo(status *bridgev2.MessageStatus, info *bridgev2.MessageStatusEventInfo) []id.UserID {
	if status == nil || info == nil || info.SourceEventID == "" || info.RoomID == "" {
		return nil
	}
	return status.DeliveredTo
}
