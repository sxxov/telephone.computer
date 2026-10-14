package localmatrix

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"time"
)

// The reads the sync service plans and streams upload windows from: one
// chat's observations in local sequence order, through the chat indexes of
// upgrade 012. They never write.

// ErrChatRows reports a stored observation the sync service cannot stream:
// an identity or time outside the bounds the store writes.
var ErrChatRows = errors.New("local chat observation is outside its stored bounds")

// MaxChatRows bounds one read of a chat's observations.
const MaxChatRows = 1000

// Queryer is a database handle or transaction the reads run on, such as the
// runtime's read-only pool.
type Queryer interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

// ChatScope names one account-local chat: its network, linked account and
// source conversation (the portal; its receiver is the account).
type ChatScope struct {
	Network   string
	AccountID string
	PortalID  string
}

// Key is the chat key of target §3.
func (chat ChatScope) Key() string {
	return ChatKey(chat.Network, chat.AccountID, chat.PortalID)
}

// ChatRowKind tells an original message part, an edit of one and a
// whole-message removal apart.
type ChatRowKind byte

const (
	ChatRowMessage ChatRowKind = 1
	ChatRowEdit    ChatRowKind = 2
	ChatRowRemoval ChatRowKind = 3
)

// ChatRow is one local observation of a chat. A removal carries only its
// identity and observation time. Removed marks a message or edit whose
// message the source removed later: the store cleared its content.
type ChatRow struct {
	Sequence          int64
	Kind              ChatRowKind
	EventID           string
	MessageID         string
	PartID            string
	RevisionID        string
	SenderID          string
	SourceTime        time.Time
	OriginalMessageAt *time.Time
	ObservedAt        *time.Time
	Text              string
	ReplyToID         string
	ReplyToPartID     *string
	MediaHandle       string
	Removed           bool
}

const chatRowsSQL = `WITH events AS (
	SELECT e.sequence, CASE WHEN e.revision_id IN ('', '0') THEN 1 ELSE 2 END AS kind,
		e.event_id, e.message_id, e.part_id, e.revision_id, e.sender_id, e.source_time,
		e.original_message_at, e.observed_at, e.text, e.reply_to_id, e.reply_to_part_id, e.media_handle,
		EXISTS (SELECT 1 FROM local_message_removal AS m
			WHERE m.network = e.network AND m.account_id = e.account_id AND m.portal_id = e.portal_id
				AND m.receiver_id = e.receiver_id AND m.message_id = e.message_id) AS removed
	FROM local_event AS e
	WHERE e.network = :network AND e.account_id = :account AND e.portal_id = :portal AND e.receiver_id = :account
		AND e.sequence > :after AND e.sequence <= :through
	ORDER BY e.sequence LIMIT :limit
), removals AS (
	SELECT sequence, 3 AS kind, event_id, message_id, '' AS part_id, '' AS revision_id, '' AS sender_id,
		NULL AS source_time, NULL AS original_message_at, observed_at, '' AS text, '' AS reply_to_id,
		NULL AS reply_to_part_id, '' AS media_handle, 1 AS removed
	FROM local_message_removal
	WHERE network = :network AND account_id = :account AND portal_id = :portal AND receiver_id = :account
		AND sequence > :after AND sequence <= :through
	ORDER BY sequence LIMIT :limit
)
SELECT * FROM events UNION ALL SELECT * FROM removals ORDER BY sequence LIMIT :limit`

// ReadChatRows reads up to limit of one chat's observations with sequences
// in (after, through], in sequence order.
func ReadChatRows(ctx context.Context, db Queryer, chat ChatScope, after, through int64, limit int) ([]ChatRow, error) {
	if !validChatScope(chat) || after < 0 || through <= after || limit < 1 || limit > MaxChatRows {
		return nil, errors.New("invalid local chat read")
	}
	rows, err := db.QueryContext(ctx, chatRowsSQL, sql.Named("network", chat.Network),
		sql.Named("account", chat.AccountID), sql.Named("portal", chat.PortalID),
		sql.Named("after", after), sql.Named("through", through), sql.Named("limit", limit))
	if err != nil {
		return nil, fmt.Errorf("read local chat observations: %w", err)
	}
	read := make([]ChatRow, 0, min(limit, 128))
	previous := after
	for rows.Next() {
		row, err := scanChatRow(rows)
		if err == nil && row.Sequence <= previous {
			err = ErrChatRows
		}
		if err != nil {
			return nil, errors.Join(err, rows.Close())
		}
		read = append(read, row)
		previous = row.Sequence
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return nil, fmt.Errorf("read local chat observations: %w", err)
	}
	return read, nil
}

func scanChatRow(rows *sql.Rows) (ChatRow, error) {
	var row ChatRow
	var sourceTime, original, observed, replyPart sql.NullString
	err := rows.Scan(&row.Sequence, &row.Kind, &row.EventID, &row.MessageID, &row.PartID, &row.RevisionID,
		&row.SenderID, &sourceTime, &original, &observed, &row.Text, &row.ReplyToID, &replyPart,
		&row.MediaHandle, &row.Removed)
	if err != nil {
		return ChatRow{}, fmt.Errorf("scan local chat observation: %w", err)
	}
	if replyPart.Valid {
		row.ReplyToPartID = &replyPart.String
	}
	if row.SourceTime, err = optionalInstant(sourceTime, row.Kind != ChatRowRemoval); err != nil {
		return ChatRow{}, err
	}
	if row.ObservedAt, err = optionalTime(observed); err != nil {
		return ChatRow{}, err
	}
	if row.OriginalMessageAt, err = optionalTime(original); err != nil {
		return ChatRow{}, err
	}
	if !validChatRow(row) {
		return ChatRow{}, ErrChatRows
	}
	return row, nil
}

func optionalInstant(value sql.NullString, required bool) (time.Time, error) {
	if !value.Valid {
		if required {
			return time.Time{}, ErrChatRows
		}
		return time.Time{}, nil
	}
	parsed, err := time.Parse(time.RFC3339Nano, value.String)
	if err != nil || parsed.IsZero() {
		return time.Time{}, ErrChatRows
	}
	return parsed.UTC(), nil
}

func optionalTime(value sql.NullString) (*time.Time, error) {
	if !value.Valid {
		return nil, nil
	}
	parsed, err := optionalInstant(value, true)
	if err != nil {
		return nil, err
	}
	return &parsed, nil
}

func validChatScope(chat ChatScope) bool {
	return (chat.Network == "whatsapp" || chat.Network == "instagram" || chat.Network == "facebook_messenger") &&
		boundedText(chat.AccountID, 256) && boundedText(chat.PortalID, 256)
}

// validChatRow keeps every identity within the source contracts' 256-byte
// opaque ids, so a planned window is one the worker can admit.
func validChatRow(row ChatRow) bool {
	if row.Sequence <= 0 || !boundedText(row.EventID, 256) || !boundedText(row.MessageID, 256) {
		return false
	}
	if row.Kind == ChatRowRemoval {
		return true
	}
	if (row.Kind != ChatRowMessage && row.Kind != ChatRowEdit) || len(row.PartID) > 256 ||
		(row.Kind == ChatRowEdit && !boundedText(row.RevisionID, 256)) || !boundedText(row.SenderID, 256) ||
		len(row.Text) > MaxTextBytes || len(row.ReplyToID) > 256 || len(row.MediaHandle) > 256 {
		return false
	}
	return row.ReplyToPartID == nil || len(*row.ReplyToPartID) <= 256
}

// ReadChatOriginal reads the original parts of one message, in sequence
// order: the events an edit job streams before the edit (P2-07).
func ReadChatOriginal(ctx context.Context, db Queryer, chat ChatScope, messageID string) ([]ChatRow, error) {
	if !validChatScope(chat) || !boundedText(messageID, 256) {
		return nil, errors.New("invalid local message read")
	}
	rows, err := db.QueryContext(ctx, `SELECT e.sequence, 1, e.event_id, e.message_id, e.part_id, e.revision_id,
		e.sender_id, e.source_time, e.original_message_at, e.observed_at, e.text, e.reply_to_id, e.reply_to_part_id,
		e.media_handle, 0
	FROM local_event AS e
	WHERE e.network = ? AND e.account_id = ? AND e.portal_id = ? AND e.receiver_id = ? AND e.message_id = ?
		AND e.revision_id IN ('', '0')
	ORDER BY e.sequence LIMIT ?`, chat.Network, chat.AccountID, chat.PortalID, chat.AccountID, messageID, MaxChatRows)
	if err != nil {
		return nil, fmt.Errorf("read local message: %w", err)
	}
	parts := []ChatRow{}
	for rows.Next() {
		row, err := scanChatRow(rows)
		if err != nil {
			return nil, errors.Join(err, rows.Close())
		}
		parts = append(parts, row)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return nil, fmt.Errorf("read local message: %w", err)
	}
	return parts, nil
}

// ChatHead reads a chat's newest observation sequence, or zero when it has none.
func ChatHead(ctx context.Context, db Queryer, chat ChatScope) (int64, error) {
	var head int64
	err := db.QueryRowContext(ctx, `SELECT max(
		COALESCE((SELECT max(sequence) FROM local_event
			WHERE network = ?1 AND account_id = ?2 AND portal_id = ?3 AND receiver_id = ?2), 0),
		COALESCE((SELECT max(sequence) FROM local_message_removal
			WHERE network = ?1 AND account_id = ?2 AND portal_id = ?3 AND receiver_id = ?2), 0))`,
		chat.Network, chat.AccountID, chat.PortalID).Scan(&head)
	if err != nil {
		return 0, fmt.Errorf("read local chat head: %w", err)
	}
	return head, nil
}

// LocalChat is one chat the read model registered (upgrade 017).
type LocalChat struct {
	Key string
	ChatScope
}

// ListLocalChats pages a network's chats in chat key order after afterKey.
func ListLocalChats(ctx context.Context, db Queryer, network, afterKey string, limit int) ([]LocalChat, error) {
	if limit < 1 || limit > MaxChatRows {
		return nil, errors.New("invalid local chat page")
	}
	rows, err := db.QueryContext(ctx, `SELECT chat_key, network, account_id, portal_id FROM local_chat
		WHERE network = ? AND chat_key > ? ORDER BY chat_key LIMIT ?`, network, afterKey, limit)
	if err != nil {
		return nil, fmt.Errorf("list local chats: %w", err)
	}
	chats := []LocalChat{}
	for rows.Next() {
		var chat LocalChat
		if err := rows.Scan(&chat.Key, &chat.Network, &chat.AccountID, &chat.PortalID); err != nil {
			return nil, errors.Join(fmt.Errorf("scan local chat: %w", err), rows.Close())
		}
		chats = append(chats, chat)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return nil, fmt.Errorf("list local chats: %w", err)
	}
	return chats, nil
}

// uploadWindowDomain names the identity digest of a planned upload window
// (C113); it replaced telephone.local-upload-window.v1 when windows became
// per chat.
const uploadWindowDomain = "telephone.computer.upload-window.v2"

// DigestUploadWindow is the identity of one planned window: the chat, its
// sequence range and, for each row it streams, the sequence, kind and source
// identity. It holds no content, so a window keeps its identity until its
// membership changes.
func DigestUploadWindow(chat ChatScope, fromSeq, throughSeq int64, rows []ChatRow) string {
	digest := sha256.New()
	digest.Write([]byte(uploadWindowDomain + "\x00"))
	var number [8]byte
	writeNumber := func(value int64) {
		binary.BigEndian.PutUint64(number[:], uint64(value))
		digest.Write(number[:])
	}
	writeString := func(value string) {
		writeNumber(int64(len(value)))
		digest.Write([]byte(value))
	}
	writeString(chat.Network)
	writeString(chat.AccountID)
	writeString(chat.PortalID)
	writeNumber(fromSeq)
	writeNumber(throughSeq)
	writeNumber(int64(len(rows)))
	for _, row := range rows {
		writeNumber(row.Sequence)
		digest.Write([]byte{byte(row.Kind)})
		writeString(row.EventID)
		writeString(row.MessageID)
		writeString(row.PartID)
		writeString(row.RevisionID)
	}
	return hex.EncodeToString(digest.Sum(nil))
}

// ReadLocalChat resolves a chat key to its chat, as the read model registered it.
func ReadLocalChat(ctx context.Context, db Queryer, key string) (LocalChat, bool, error) {
	chat := LocalChat{Key: key}
	err := db.QueryRowContext(ctx, `SELECT network, account_id, portal_id FROM local_chat WHERE chat_key = ?`, key).
		Scan(&chat.Network, &chat.AccountID, &chat.PortalID)
	if errors.Is(err, sql.ErrNoRows) {
		return LocalChat{}, false, nil
	}
	if err != nil {
		return LocalChat{}, false, fmt.Errorf("read local chat: %w", err)
	}
	return chat, true, nil
}

// LatestRevision is a message's newest edit revision observed before
// `before`, or "" when it was never edited.
func LatestRevision(ctx context.Context, db Queryer, chat ChatScope, messageID string, before int64) (string, error) {
	var revision string
	err := db.QueryRowContext(ctx, `SELECT revision_id FROM local_event
		WHERE network = ? AND account_id = ? AND portal_id = ? AND receiver_id = ? AND message_id = ?
			AND revision_id NOT IN ('', '0') AND sequence < ?
		ORDER BY sequence DESC LIMIT 1`, chat.Network, chat.AccountID, chat.PortalID, chat.AccountID, messageID, before).
		Scan(&revision)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("read latest revision: %w", err)
	}
	return revision, nil
}

// LatestEdit is the sequence of a message's newest edit, or zero when none.
func LatestEdit(ctx context.Context, db Queryer, chat ChatScope, messageID string) (int64, error) {
	var sequence int64
	err := db.QueryRowContext(ctx, `SELECT COALESCE(max(sequence), 0) FROM local_event
		WHERE network = ? AND account_id = ? AND portal_id = ? AND receiver_id = ? AND message_id = ?
			AND revision_id NOT IN ('', '0')`, chat.Network, chat.AccountID, chat.PortalID, chat.AccountID, messageID).
		Scan(&sequence)
	if err != nil {
		return 0, fmt.Errorf("read latest edit: %w", err)
	}
	return sequence, nil
}
