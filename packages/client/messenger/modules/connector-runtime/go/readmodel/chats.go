package readmodel

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"telephone.computer/connector-runtime/localmatrix"
)

// ChatQuery reads one page of chats, newest activity first.
type ChatQuery struct {
	Network string
	// After is the Cursor of the last chat on the previous page; empty starts at the top.
	After     string
	Limit     int
	UnreadMax int
}

// Chat is one chat summary.
type Chat struct {
	ChatKey        string
	AccountID      string
	ConversationID string
	Title          *string
	Avatar         *string
	UnreadCount    int64
	LastEvent      *Event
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
}

// ListChats pages every chat with a local event, ordered by the source time of
// its newest message.
func ListChats(ctx context.Context, db *sql.DB, query ChatQuery) (Chats, error) {
	activity, afterKey, ok := "", "", query.After == ""
	if !ok {
		activity, afterKey, ok = parseChatCursor(query.After)
	}
	if !ok || query.Limit < 1 || query.UnreadMax < 1 {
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
		page.Chats = make([]Chat, 0, len(rows))
		for _, row := range rows {
			if err := describeChat(ctx, txn, query, &row); err != nil {
				return err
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

// portalProfile reads a chat's title and avatar; nil when unknown. A direct
// chat without a name of its own is titled by the other person, by the rule
// of the app's sender labels (personLabel). This is the condition under which
// bridgev2's PrivateChatPortalMeta would copy the person's name into the
// portal, applied at read time instead: that copy is not saved when the
// person is renamed, and an unnamed person would leave the title empty.
func portalProfile(ctx context.Context, txn *sql.Tx, network, portalID, receiverID string) (*string, *string, error) {
	var title, avatar, otherUser string
	var direct bool
	err := txn.QueryRowContext(ctx, `SELECT name, avatar_mxc, COALESCE(other_user_id, ''),
			room_type = 'dm' AND NOT name_is_custom AND COALESCE(other_user_id, '') != ''
		FROM portal WHERE bridge_id = ? AND id = ? AND receiver = ?`,
		localmatrix.BridgeID(network), portalID, receiverID).Scan(&title, &avatar, &otherUser, &direct)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil, nil
	}
	if err != nil {
		return nil, nil, fmt.Errorf("read chat title: %w", err)
	}
	if direct {
		profiles, err := readProfiles(ctx, txn, network, []string{otherUser})
		if err != nil {
			return nil, nil, err
		}
		title = personLabel(otherUser, profiles[otherUser])
	}
	return nullable(title), nullable(avatar), nil
}

// describeChat fills one page row: its bridge title and avatar, its newest
// message and its bounded unread count.
func describeChat(ctx context.Context, txn *sql.Tx, query ChatQuery, row *chatRow) error {
	var err error
	row.chat.Title, row.chat.Avatar, err = portalProfile(ctx, txn, query.Network, row.identity.portalID, row.identity.receiverID)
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
			row.chat.LastEvent = &events[0]
		}
	}
	err = txn.QueryRowContext(ctx, `SELECT COUNT(*) FROM (SELECT 1 FROM local_event AS e
		WHERE e.network = ? AND e.account_id = ? AND e.portal_id = ? AND e.receiver_id = ?
			AND e.sequence > COALESCE((SELECT read.sequence FROM local_room AS room
				JOIN local_event AS read ON read.event_id = room.read_event_id WHERE room.room_id = ?), 0)
			AND e.revision_id IN ('', '0') AND e.sender_id != e.account_id
			AND NOT EXISTS (SELECT 1 FROM local_message_removal AS m
				WHERE m.network = e.network AND m.account_id = e.account_id AND m.portal_id = e.portal_id
					AND m.receiver_id = e.receiver_id AND m.message_id = e.message_id)
		LIMIT ?)`, query.Network, row.identity.accountID, row.identity.portalID, row.identity.receiverID,
		row.identity.roomID, query.UnreadMax).Scan(&row.chat.UnreadCount)
	if err != nil {
		return fmt.Errorf("count unread chat messages: %w", err)
	}
	return nil
}
