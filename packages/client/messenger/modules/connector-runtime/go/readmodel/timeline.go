package readmodel

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// TimelineQuery reads one chat's messages before a position, newest first, in
// the order the messages were sent: by source time, and by observation
// sequence among messages of one instant (C150). A message the source told
// late, or history that arrived after newer messages, has a higher sequence
// than they and still sits at its place in time.
type TimelineQuery struct {
	Network string
	ChatKey string
	// Before is the Cursor of the last message of the previous page, exclusive; empty reads from the newest.
	Before string
	Limit  int
}

// Timeline is one page of a chat's messages. More reports that older
// messages remain after the last one returned.
type Timeline struct {
	Found  bool
	Events []Event
	More   bool
}

// timeOrder is a message time as the context time index writes it: fixed
// width, so that text order is time order.
const timeOrder = "2006-01-02T15:04:05.000000000Z"

var timelineCursor = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{9}Z/\d{1,19}$`)

// Cursor continues a timeline after an event: its time and its sequence.
func (event Event) Cursor() string {
	sent, err := time.Parse(time.RFC3339Nano, event.SentAt)
	if err != nil {
		return ""
	}
	return sent.UTC().Format(timeOrder) + "/" + strconv.FormatInt(event.Sequence, 10)
}

func parseTimelineCursor(cursor string) (string, int64, bool) {
	if cursor == "" {
		return "9999-12-31T23:59:59.999999999Z", math.MaxInt64, true
	}
	if !timelineCursor.MatchString(cursor) {
		return "", 0, false
	}
	separator := strings.IndexByte(cursor, '/')
	sequence, err := strconv.ParseInt(cursor[separator+1:], 10, 64)
	return cursor[:separator], sequence, err == nil
}

// An event's sort time, as the context time index writes it, from the stored
// source time (RFC 3339 with a fraction of any width): for the messages the
// index no longer holds, which the source removed and the timeline still shows
// as removed.
const storedTimeOrder = `substr(p.source_time, 1, 19) || '.' || substr(CASE WHEN length(p.source_time) > 20
	THEN substr(p.source_time, 21, length(p.source_time) - 21) ELSE '' END || '000000000', 1, 9) || 'Z'`

// timelineOrder lists one chat's ordinary messages newest first by time and
// sequence, from the context time index by one seek and a walk down; the few
// removed messages, which the index drops, join it by their stored time.
const timelineOrder = `SELECT t.sequence AS sequence, t.source_time_order AS at
	FROM local_context_time_index AS t JOIN local_event AS p ON p.sequence = t.sequence
	WHERE t.network = ?1 AND t.account_id = ?2 AND t.portal_id = ?3 AND t.receiver_id = ?4 AND t.valid = 1
		AND p.revision_id IN ('', '0')
		AND NOT EXISTS (SELECT 1 FROM local_message_removal AS m WHERE m.network = p.network AND m.account_id = p.account_id
			AND m.portal_id = p.portal_id AND m.receiver_id = p.receiver_id AND m.message_id = p.message_id)
		AND (t.source_time_order < ?5 OR (t.source_time_order = ?5 AND t.sequence < ?6))
	UNION ALL
	SELECT p.sequence, ` + storedTimeOrder + `
	FROM local_message_removal AS m JOIN local_event AS p ON p.network = m.network AND p.account_id = m.account_id
		AND p.portal_id = m.portal_id AND p.receiver_id = m.receiver_id AND p.message_id = m.message_id
	WHERE m.network = ?1 AND m.account_id = ?2 AND m.portal_id = ?3 AND m.receiver_id = ?4
		AND p.revision_id IN ('', '0')
		AND (` + storedTimeOrder + ` < ?5 OR (` + storedTimeOrder + ` = ?5 AND p.sequence < ?6))
	ORDER BY at DESC, sequence DESC LIMIT ?7`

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

// ReadTimeline pages one chat in time order (`timelineOrder`). Edits fold
// into the message they change.
func ReadTimeline(ctx context.Context, db *sql.DB, query TimelineQuery) (Timeline, error) {
	at, sequence, ok := parseTimelineCursor(query.Before)
	if query.Limit < 1 || !ok {
		return Timeline{}, ErrInvalidQuery
	}
	var page Timeline
	err := readTx(ctx, db, func(txn *sql.Tx) error {
		chat, found, err := readChat(ctx, txn, query.Network, query.ChatKey)
		if err != nil || !found {
			return err
		}
		page.Found = true
		events, err := readEvents(ctx, txn, `SELECT `+eventColumns+` FROM (`+timelineOrder+`) AS ordered
			JOIN local_event AS e ON e.sequence = ordered.sequence ORDER BY ordered.at DESC, e.sequence DESC`,
			query.Network, chat.accountID, chat.portalID, chat.receiverID, at, sequence, query.Limit+1)
		if err != nil {
			return err
		}
		page.Events = events
		if err := resolveReplies(ctx, txn, query.Network, chat, page.Events); err != nil {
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
