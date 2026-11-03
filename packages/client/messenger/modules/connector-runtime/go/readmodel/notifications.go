package readmodel

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

// NotificationQuery reads what one notification pass shows (M0, M4b): the
// newest unread incoming messages observed after the previous pass.
type NotificationQuery struct {
	Network string
	// After is the highest local sequence the previous pass saw; only later
	// observations are read.
	After int64
	// NotBefore drops messages the source sent before it, to the second: the
	// time the device armed its notification cursor. Each WhatsApp account's
	// link time bounds its own messages too, so the history a source hands
	// over after pairing is never news. Zero keeps every message.
	NotBefore time.Time
	// Now is when the pass reads; a chat muted past it is left out.
	Now   time.Time
	Limit int
}

// Notification is one incoming message to show in a notification. Its text
// stays on the device: it goes only to the OS notification (C61).
type Notification struct {
	Sequence int64
	ChatKey  string
	// ChatTitle is a group's name, or a direct chat's title by the other
	// person (PersonLabel); SenderName labels the sender. Each is nil when
	// unknown.
	ChatTitle  *string
	SenderName *string
	SenderID   string
	// Group is false only for a direct chat.
	Group  bool
	SentAt string
	Text   string
	Media  bool
}

// Notifications are the newest notifiable messages, newest first. More
// reports that older notifiable messages were left out by the limit. Last is
// the highest local sequence when the pass read, the next pass's After. Left
// counts the messages the pass considered and did not show.
type Notifications struct {
	Messages []Notification
	More     bool
	Last     int64
	Left     Left
}

// Left counts a pass's messages that no notification shows, by the first rule
// that left each out. It holds counts only: it says why a push woke the phone
// for nothing, the rate the iOS notification-filtering decision rests on
// (RFC §5.8).
type Left struct {
	// Own messages: sent by the account, from this phone or another device.
	Own int64
	// History: sent before the cursor was armed or the account was linked.
	History int64
	// Muted: in a chat muted past the pass.
	Muted int64
	// Read: already read, on another device, when the pass read.
	Read int64
}

// Plus is the counts of two passes together.
func (left Left) Plus(other Left) Left {
	return Left{Own: left.Own + other.Own, History: left.History + other.History,
		Muted: left.Muted + other.Muted, Read: left.Read + other.Read}
}

// A pass considers the ordinary messages observed after the previous pass,
// by the primary key's range, so it reads only what arrived since then. Edits
// fold in as in the timeline.
const (
	passRows = `FROM local_event AS e
JOIN local_chat AS c ON c.network = e.network AND c.account_id = e.account_id
	AND c.portal_id = e.portal_id AND c.receiver_id = e.receiver_id`
	passScope = `e.sequence > :after AND e.network = :network AND e.revision_id IN ('', '0')`
)

// The rules a considered message must pass to notify, each written once so
// the pass and its count of what it left out (leftOut) read the same rules.
// Times compare as SQLite julian days, to the second, because stored RFC 3339
// text varies in its fraction.
const (
	incomingRule = `e.sender_id != e.account_id`
	unreadRule   = `e.sequence > COALESCE((SELECT read.sequence FROM local_room AS room
		JOIN local_event AS read ON read.event_id = room.read_event_id WHERE room.room_id = c.room_id), 0)`
	// Messages sent before the cursor was armed, or before their account was
	// linked, are history.
	newsRule = `julianday(e.source_time) >= MAX(julianday(:not_before), COALESCE((SELECT
		julianday(strftime('%Y-%m-%d %H:%M:%S', lineage.recorded_at)) FROM local_account_lineage AS lineage
		WHERE lineage.epoch = e.link_epoch), 0))`
	unmutedRule = `NOT EXISTS (SELECT 1 FROM local_room AS muted WHERE muted.room_id = c.room_id
		AND muted.mute_until != '' AND julianday(muted.mute_until) > julianday(:now))`
)

// notifiable selects the considered messages that pass every rule: incoming,
// unread, news and not muted; the source has not removed them
// (scanNotification).
const notifiable = `SELECT c.chat_key, p.name, p.room_type,
	CASE WHEN p.room_type = 'dm' AND NOT p.name_is_custom THEN COALESCE(p.other_user_id, '') ELSE '' END,
	` + eventColumns + `
` + passRows + `
LEFT JOIN portal AS p ON p.bridge_id = :bridge AND p.id = e.portal_id AND p.receiver = e.receiver_id
WHERE ` + passScope + ` AND ` + incomingRule + ` AND ` + unreadRule + ` AND ` + newsRule + ` AND ` + unmutedRule + `
ORDER BY e.sequence DESC LIMIT :limit`

// leftOut counts the considered messages that fail a rule, by the first one
// they fail. A muted chat counts before a read, which is a race with another
// device.
const leftOut = `SELECT CASE WHEN NOT (` + incomingRule + `) THEN 'own'
	WHEN NOT (` + newsRule + `) THEN 'history'
	WHEN NOT (` + unmutedRule + `) THEN 'muted'
	ELSE 'read' END, COUNT(*)
` + passRows + `
WHERE ` + passScope + ` AND NOT (` + incomingRule + ` AND ` + unreadRule + ` AND ` + newsRule + ` AND ` + unmutedRule + `)
GROUP BY 1`

// sqliteTime is a time as SQLite's date functions read it, in UTC.
func sqliteTime(at time.Time) string {
	return at.UTC().Format("2006-01-02 15:04:05.000")
}

// ReadNotifications reads one pass in one read transaction, so Last covers
// exactly the messages the pass considered.
func ReadNotifications(ctx context.Context, db *sql.DB, query NotificationQuery) (Notifications, error) {
	if query.Limit < 1 || query.After < 0 {
		return Notifications{}, ErrInvalidQuery
	}
	var page Notifications
	scope := []any{sql.Named("after", query.After), sql.Named("network", query.Network),
		sql.Named("not_before", sqliteTime(query.NotBefore.Truncate(time.Second))), sql.Named("now", sqliteTime(query.Now))}
	err := readTx(ctx, db, func(txn *sql.Tx) error {
		if err := txn.QueryRowContext(ctx, `SELECT COALESCE(MAX(sequence), 0) FROM local_event`).Scan(&page.Last); err != nil {
			return fmt.Errorf("read newest local sequence: %w", err)
		}
		// A count never costs a notification: when it fails, the pass goes on without it.
		if left, err := countLeftOut(ctx, txn, scope); err == nil {
			page.Left = left
		}
		rows, err := txn.QueryContext(ctx, notifiable, append(scope,
			sql.Named("bridge", localmatrix.BridgeID(query.Network)), sql.Named("limit", query.Limit+1))...)
		if err != nil {
			return fmt.Errorf("read notifiable messages: %w", err)
		}
		var peers []string
		for rows.Next() {
			message, peer, keep, err := scanNotification(rows)
			if err != nil {
				return errors.Join(fmt.Errorf("scan notifiable message: %w", err), rows.Close())
			}
			if keep {
				page.Messages, peers = append(page.Messages, message), append(peers, peer)
			}
		}
		if err := errors.Join(rows.Err(), rows.Close()); err != nil {
			return fmt.Errorf("read notifiable messages: %w", err)
		}
		return labelNotifications(ctx, txn, query.Network, page.Messages, peers)
	})
	if err != nil {
		return Notifications{}, err
	}
	if len(page.Messages) > query.Limit {
		page.Messages, page.More = page.Messages[:query.Limit], true
	}
	return page, nil
}

// countLeftOut counts the pass's messages that fail a rule (leftOut).
func countLeftOut(ctx context.Context, txn *sql.Tx, scope []any) (Left, error) {
	rows, err := txn.QueryContext(ctx, leftOut, scope...)
	if err != nil {
		return Left{}, fmt.Errorf("count messages left out: %w", err)
	}
	var left Left
	counts := map[string]*int64{"own": &left.Own, "history": &left.History, "muted": &left.Muted, "read": &left.Read}
	for rows.Next() {
		var rule string
		var count int64
		if err := rows.Scan(&rule, &count); err != nil {
			return Left{}, errors.Join(fmt.Errorf("scan messages left out: %w", err), rows.Close())
		}
		*counts[rule] = count
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return Left{}, fmt.Errorf("count messages left out: %w", err)
	}
	return left, nil
}

// scanNotification reads one row and the other person of its direct chat;
// false for a message the source removed.
func scanNotification(rows *sql.Rows) (Notification, string, bool, error) {
	var message Notification
	var title, roomType, peer sql.NullString
	event, err := scanEvent(prefixedRows{rows, []any{&message.ChatKey, &title, &roomType, &peer}})
	if err != nil || event.Removed {
		return Notification{}, "", false, err
	}
	message.Sequence, message.SenderID, message.SentAt = event.Sequence, event.SenderID, event.SentAt
	message.Text, message.Media = event.Text, event.Media != nil
	message.ChatTitle = nullable(title.String)
	message.Group = roomType.String != "dm"
	return message, peer.String, true, nil
}

// labelNotifications names each message's sender, when the bridge knows
// them, and titles direct chats by the other person, in one profile read.
func labelNotifications(ctx context.Context, txn *sql.Tx, network string, messages []Notification, peers []string) error {
	refs := make([]string, 0, 2*len(messages))
	seen := map[string]bool{}
	for index, message := range messages {
		for _, ref := range []string{message.SenderID, peers[index]} {
			if ref != "" && !seen[ref] {
				seen[ref], refs = true, append(refs, ref)
			}
		}
	}
	if len(refs) == 0 {
		return nil
	}
	profiles, err := readProfiles(ctx, txn, network, refs)
	if err != nil {
		return err
	}
	for index := range messages {
		message := &messages[index]
		if profile, known := profiles[message.SenderID]; known {
			message.SenderName = nullable(PersonLabel(message.SenderID, profile).Text)
		}
		if peer := peers[index]; peer != "" {
			message.ChatTitle = nullable(PersonLabel(peer, profiles[peer]).Text)
		}
	}
	return nil
}

// prefixedRows scans leading columns into prefix, then the rest into dest.
type prefixedRows struct {
	rows   *sql.Rows
	prefix []any
}

func (row prefixedRows) Scan(dest ...any) error {
	return row.rows.Scan(append(row.prefix, dest...)...)
}
