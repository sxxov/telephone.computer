// Package readmodel answers the UI's paged reads from the device-local
// database: chats, one chat's timeline and sender profiles. It reads through
// the runtime's read-only connection pool, one read transaction per call, and
// never takes the runtime's write mutex.
package readmodel

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

// ReadTimeout bounds one read call; a read that waits longer than this on
// SQLite is failing, not slow.
const ReadTimeout = 5 * time.Second

// ErrInvalidQuery reports a query the runtime should never have built.
var ErrInvalidQuery = errors.New("invalid read model query")

// Reply names the message a timeline message replies to.
type Reply struct {
	MessageID string
	PartID    *string
}

// Event is one message part in a timeline, with its latest edit applied.
type Event struct {
	Sequence  int64
	MessageID string
	PartID    string
	SenderID  string
	// FromMe is true when the account sent the message, from this phone or another of its devices: the account's
	// own message is saved with the account as its sender, whatever id the source named (C150).
	FromMe bool
	// Status is what the source told of the account's own message: "sent", "delivered" or "read"; empty for
	// another person's message and for a removed one (C150).
	Status  string
	SentAt  string
	Text    string
	Edited  bool
	Removed bool
	ReplyTo *Reply
	Media   *string
	// MediaKind is what the attachment is; nil without one.
	MediaKind *string
	// MediaName, MediaSize and MediaDurationMs are what the source said of the
	// attachment's file; nil when it said nothing.
	MediaName       *string
	MediaSize       *int64
	MediaDurationMs *int64
	// eventID is the message part's event, which receipts name.
	eventID string
}

// readTx runs fn in one read transaction, so a call sees one snapshot.
func readTx(ctx context.Context, db *sql.DB, fn func(*sql.Tx) error) error {
	txn, err := db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return fmt.Errorf("begin read model transaction: %w", err)
	}
	if err := fn(txn); err != nil {
		return errors.Join(err, txn.Rollback())
	}
	if err := txn.Commit(); err != nil {
		return fmt.Errorf("finish read model transaction: %w", err)
	}
	return nil
}

// eventColumns select one ordinary message row `e` with its latest edit text
// and whether the source removed it. The edit lookup orders by +r.sequence so
// that SQLite, which has no statistics on a device, seeks the message's own
// rows instead of walking the chat in sequence order.
const eventColumns = `e.event_id, e.sequence, e.message_id, e.part_id, e.sender_id, e.source_time, e.text,
	e.reply_to_id, e.reply_to_part_id, e.media_handle, e.media_kind,
	e.media_name, e.media_size, e.media_duration_ms,
	(SELECT r.text FROM local_event AS r
		WHERE r.network = e.network AND r.account_id = e.account_id AND r.portal_id = e.portal_id
			AND r.receiver_id = e.receiver_id AND r.message_id = e.message_id AND r.part_id = e.part_id
			AND r.revision_id NOT IN ('', '0')
		ORDER BY +r.sequence DESC LIMIT 1),
	EXISTS (SELECT 1 FROM local_message_removal AS m
		WHERE m.network = e.network AND m.account_id = e.account_id AND m.portal_id = e.portal_id
			AND m.receiver_id = e.receiver_id AND m.message_id = e.message_id),
	e.sender_id = e.account_id`

func scanEvent(row interface{ Scan(...any) error }) (Event, error) {
	var event Event
	var replyTo, media, kind, name string
	var size, duration int64
	var replyPart, edit sql.NullString
	err := row.Scan(&event.eventID, &event.Sequence, &event.MessageID, &event.PartID, &event.SenderID, &event.SentAt, &event.Text,
		&replyTo, &replyPart, &media, &kind, &name, &size, &duration, &edit, &event.Removed, &event.FromMe)
	if err != nil {
		return Event{}, err
	}
	if replyTo != "" {
		event.ReplyTo = &Reply{MessageID: replyTo}
		if replyPart.Valid {
			event.ReplyTo.PartID = &replyPart.String
		}
	}
	switch {
	case event.Removed:
		event.Text = ""
	case edit.Valid:
		event.Text, event.Edited = edit.String, true
		fallthrough
	default:
		if media != "" {
			event.Media = &media
			// Attachments stored before kinds were kept show as files.
			event.MediaKind = &kind
			if kind == "" {
				*event.MediaKind = "file"
			}
			event.MediaName = nullable(name)
			if size > 0 {
				event.MediaSize = &size
			}
			if duration > 0 {
				event.MediaDurationMs = &duration
			}
		}
	}
	return event, nil
}

func nullable(value string) *string {
	if value == "" {
		return nil
	}
	return &value
}
