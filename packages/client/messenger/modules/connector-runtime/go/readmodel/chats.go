package readmodel

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// ChatQuery reads one page of chats, newest activity first.
type ChatQuery struct {
	Network string
	// After is the Cursor of the last chat on the previous page; empty starts at the top.
	After     string
	Limit     int
	UnreadMax int
	// Now is when the page reads: a chat whose mute ends after it is muted.
	Now time.Time
}

// Chat is one chat summary.
type Chat struct {
	ChatKey        string
	AccountID      string
	ConversationID string
	// Title is the whole title; TitleNote is its lighter part ("~push name").
	Title       *string
	TitleNote   *string
	Avatar      *string
	UnreadCount int64
	LastEvent   *Event
	// Group is false for a direct chat, which the bridge types "dm", and for
	// a chat whose portal the bridge has not saved. Every other portal is a
	// group: bridgev2 leaves a group's room type empty (or "space").
	Group bool
	// LastSender labels who sent a group's newest message, as the app names
	// people less the lighter note (Label.Main); nil for a direct chat, for
	// the user's own message and for a chat without messages.
	LastSender *string
	// Members counts a group's joined people, the user included and the
	// bridge's bot not; nil for a direct chat and until the bridge listed any.
	Members *int64
	// Muted is true while the source's mute of the chat has not ended.
	Muted bool
	// Cursor continues the list after this chat.
	Cursor string
}

// Chats is one page of chats. More reports that more chats follow.
type Chats struct {
	Chats []Chat
	More  bool
}

// A chat's activity key is its newest ordinary message's source time and
// sequence, fixed width so that text order is time order. Chats without one
// sort last.
var activityKey = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{9}Z/\d{19}$`)
var chatKeyPattern = regexp.MustCompile(`^[0-9a-f]{64}$`)

func chatCursor(activity, chatKey string) string {
	return activity + "|" + chatKey
}

func parseChatCursor(cursor string) (string, string, bool) {
	separator := strings.LastIndexByte(cursor, '|')
	if separator < 0 {
		return "", "", false
	}
	activity, chatKey := cursor[:separator], cursor[separator+1:]
	if (activity != "" && !activityKey.MatchString(activity)) || !chatKeyPattern.MatchString(chatKey) {
		return "", "", false
	}
	return activity, chatKey, true
}

// chatOrder computes each chat's activity once (MATERIALIZED: a flattened
// subquery would run again for every reference), each by one seek into
// local_context_time_chat_order.
const chatOrder = `WITH chats AS MATERIALIZED (
	SELECT c.chat_key, c.account_id, c.portal_id, c.receiver_id, c.room_id,
		COALESCE((SELECT t.source_time_order || '/' || printf('%019d', t.sequence)
			FROM local_context_time_index AS t JOIN local_event AS e ON e.sequence = t.sequence
			WHERE t.network = c.network AND t.account_id = c.account_id AND t.portal_id = c.portal_id
				AND t.receiver_id = c.receiver_id AND t.valid = 1 AND e.revision_id IN ('', '0')
			ORDER BY t.source_time_order DESC, t.sequence DESC LIMIT 1), '') AS activity
	FROM local_chat AS c WHERE c.network = ?
)
SELECT chat_key, account_id, portal_id, receiver_id, room_id, activity FROM chats
WHERE ? OR activity < ? OR (activity = ? AND chat_key < ?)
ORDER BY activity DESC, chat_key DESC LIMIT ?`

type chatRow struct {
	chat     Chat
	identity chatIdentity
	activity string
	name     chatName
	// sender is the source id of a group's newest incoming message's sender.
	sender string
}

// ListChats pages every chat with a local event, ordered by the source time of
// its newest message.
func ListChats(ctx context.Context, db *sql.DB, query ChatQuery) (Chats, error) {
	activity, afterKey, ok := "", "", query.After == ""
	if !ok {
		activity, afterKey, ok = parseChatCursor(query.After)
	}
	if !ok || query.Limit < 1 || query.UnreadMax < 1 || query.Now.IsZero() {
		return Chats{}, ErrInvalidQuery
	}
	var page Chats
	err := readTx(ctx, db, func(txn *sql.Tx) error {
		rows, err := orderChats(ctx, txn, query, activity, afterKey)
		if err != nil {
			return err
		}
		if len(rows) > query.Limit {
			rows, page.More = rows[:query.Limit], true
		}
		people := make([]string, 0, 2*len(rows))
		for index := range rows {
			if err := describeChat(ctx, txn, query, &rows[index]); err != nil {
				return err
			}
			people = append(people, rows[index].name.peer, rows[index].sender)
		}
		peers, err := readPeers(ctx, txn, query.Network, people)
		if err != nil {
			return err
		}
		page.Chats = make([]Chat, 0, len(rows))
		for _, row := range rows {
			row.chat.Title, row.chat.TitleNote, row.chat.Avatar = row.name.shown(peers)
			if row.sender != "" {
				row.chat.LastSender = nullable(peers[row.sender].label.Main())
			}
			page.Chats = append(page.Chats, row.chat)
		}
		return nil
	})
	if err != nil {
		return Chats{}, err
	}
	return page, nil
}

func orderChats(ctx context.Context, txn *sql.Tx, query ChatQuery, activity, afterKey string) ([]chatRow, error) {
	rows, err := txn.QueryContext(ctx, chatOrder, query.Network, query.After == "", activity, activity, afterKey, query.Limit+1)
	if err != nil {
		return nil, fmt.Errorf("order local chats: %w", err)
	}
	var chats []chatRow
	for rows.Next() {
		var row chatRow
		err := rows.Scan(&row.chat.ChatKey, &row.identity.accountID, &row.identity.portalID,
			&row.identity.receiverID, &row.identity.roomID, &row.activity)
		if err != nil {
			return nil, errors.Join(fmt.Errorf("scan local chat: %w", err), rows.Close())
		}
		row.chat.AccountID, row.chat.ConversationID = row.identity.accountID, row.identity.portalID
		row.chat.Cursor = chatCursor(row.activity, row.chat.ChatKey)
		chats = append(chats, row)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return nil, fmt.Errorf("order local chats: %w", err)
	}
	return chats, nil
}

// describeChat fills one page row: its name, its newest message, its room
// state and its bounded unread count. ListChats titles chats, gives them
// avatars and labels their newest senders after.
func describeChat(ctx context.Context, txn *sql.Tx, query ChatQuery, row *chatRow) error {
	var err error
	row.name, err = readChatName(ctx, txn, query.Network, row.identity.portalID, row.identity.receiverID)
	if err != nil {
		return err
	}
	if row.activity != "" {
		sequence, err := strconv.ParseInt(row.activity[strings.IndexByte(row.activity, '/')+1:], 10, 64)
		if err != nil {
			return fmt.Errorf("read chat activity: %w", err)
		}
		events, err := readEvents(ctx, txn, `SELECT `+eventColumns+` FROM local_event AS e WHERE e.sequence = ?`, sequence)
		if err != nil {
			return err
		}
		if len(events) == 1 {
			if err := attachStatus(ctx, txn, row.identity.roomID, events); err != nil {
				return err
			}
			row.chat.LastEvent = &events[0]
		}
	}
	row.chat.Group = row.name.group
	if last := row.chat.LastEvent; row.chat.Group && last != nil && last.SenderID != row.identity.accountID {
		row.sender = last.SenderID
	}
	if err := describeRoom(ctx, txn, query.Now, row); err != nil {
		return err
	}
	// Unread are the others' messages after the read position, in the order they were seen and in time: a message
	// of older time that arrives later (history the source sent after the chat was read) is not news (C150).
	err = txn.QueryRowContext(ctx, `SELECT COUNT(*) FROM (SELECT 1 FROM local_event AS e
		WHERE e.network = ? AND e.account_id = ? AND e.portal_id = ? AND e.receiver_id = ?
			AND e.sequence > COALESCE((SELECT read.sequence FROM local_room AS room
				JOIN local_event AS read ON read.event_id = room.read_event_id WHERE room.room_id = ?), 0)
			AND julianday(e.source_time) >= COALESCE((SELECT julianday(read.source_time) FROM local_room AS room
				JOIN local_event AS read ON read.event_id = room.read_event_id WHERE room.room_id = ?), 0)
			AND e.revision_id IN ('', '0') AND e.sender_id != e.account_id
			AND NOT EXISTS (SELECT 1 FROM local_message_removal AS m
				WHERE m.network = e.network AND m.account_id = e.account_id AND m.portal_id = e.portal_id
					AND m.receiver_id = e.receiver_id AND m.message_id = e.message_id)
		LIMIT ?)`, query.Network, row.identity.accountID, row.identity.portalID, row.identity.receiverID,
		row.identity.roomID, row.identity.roomID, query.UnreadMax).Scan(&row.chat.UnreadCount)
	if err != nil {
		return fmt.Errorf("count unread chat messages: %w", err)
	}
	return nil
}
