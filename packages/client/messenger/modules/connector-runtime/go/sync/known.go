package sync

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"unicode/utf16"

	"telephone.computer/connector-runtime/localmatrix"
)

// Messages another device already uploaded (M3b). Two devices of one owner
// see the same messages but plan different windows: sequences and observed
// times are device-local, so their digests differ. Before a live window or a
// history run is first enqueued, the device holding the chat's upload lock
// asks the API which of its messages the owner's tenant already holds at
// their revisions, and leaves those out; a history run counts them
// processed. The answers are kept in sync_known_source (upgrade 020), so a
// window rebuilt later, after a restart or when its worker asks for it,
// leaves out the same messages and keeps its digest. Window boundaries stay
// sequence ranges; only ids and revisions reach the API.

// sourceKey names one revision of one source message.
type sourceKey struct {
	MessageID string `json:"sourceMessageId"`
	Revision  string `json:"revision"`
}

// maxSourceIDLength is MAX_OPAQUE_ID_LENGTH, in the UTF-16 units the API counts.
const maxSourceIDLength = 256

// askable reports whether the API accepts key in a status request. A longer
// id is never committed, since no window carrying it is admitted.
func askable(key sourceKey) bool {
	for _, value := range []string{key.MessageID, key.Revision} {
		if units := len(utf16.Encode([]rune(value))); units < 1 || units > maxSourceIDLength {
			return false
		}
	}
	return true
}

// currentSources is each message of a window's rows at its revision there,
// in first-seen order: its last edit's in the window, else the original.
// The worker's commit lists the same; an edit of a message outside the rows
// names nothing.
func currentSources(rows []localmatrix.ChatRow) []sourceKey {
	order := []string{}
	revision := map[string]string{}
	for _, row := range rows {
		_, seen := revision[row.MessageID]
		switch {
		case row.Kind == localmatrix.ChatRowMessage && !seen:
			order = append(order, row.MessageID)
			revision[row.MessageID] = originalRevision
		case row.Kind == localmatrix.ChatRowEdit && seen:
			revision[row.MessageID] = row.RevisionID
		}
	}
	keys := make([]sourceKey, len(order))
	for index, id := range order {
		keys[index] = sourceKey{MessageID: id, Revision: revision[id]}
	}
	return keys
}

// withoutKnown leaves out every row of the messages held names at their
// window revision. It returns the rows kept and how many message rows (the
// unit history coverage counts) it left out.
func withoutKnown(rows []localmatrix.ChatRow, held map[sourceKey]bool) ([]localmatrix.ChatRow, int64) {
	drop := map[string]bool{}
	for _, key := range currentSources(rows) {
		if held[key] {
			drop[key.MessageID] = true
		}
	}
	if len(drop) == 0 {
		return rows, 0
	}
	kept := make([]localmatrix.ChatRow, 0, len(rows))
	var dropped int64
	for _, row := range rows {
		switch {
		case !drop[row.MessageID]:
			kept = append(kept, row)
		case row.Kind == localmatrix.ChatRowMessage:
			dropped++
		}
	}
	return kept, dropped
}

// hasMessage reports whether rows hold a message, not only edits of
// messages planned elsewhere, which are reported as edits of their own.
func hasMessage(rows []localmatrix.ChatRow) bool {
	for _, row := range rows {
		if row.Kind == localmatrix.ChatRowMessage {
			return true
		}
	}
	return false
}

// knownSources is sync_known_source: the revisions the API said the owner's
// tenant holds, per chat.
type knownSources struct {
	db *sql.DB
}

// lookup returns the recorded revisions of the messages keys name.
func (k knownSources) lookup(ctx context.Context, chatKey string, keys []sourceKey) (map[sourceKey]bool, error) {
	held := map[sourceKey]bool{}
	for start := 0; start < len(keys); start += knownLookupPage {
		page := keys[start:min(start+knownLookupPage, len(keys))]
		args := make([]any, 0, len(page)+1)
		args = append(args, chatKey)
		for _, key := range page {
			args = append(args, key.MessageID)
		}
		marks := strings.TrimSuffix(strings.Repeat("?,", len(page)), ",")
		if err := k.read(ctx, held, `SELECT message_id, revision FROM sync_known_source
			WHERE chat_key = ? AND message_id IN (`+marks+`)`, args); err != nil {
			return nil, err
		}
	}
	return held, nil
}

func (k knownSources) read(ctx context.Context, into map[sourceKey]bool, query string, args []any) error {
	rows, err := k.db.QueryContext(ctx, query, args...)
	if err != nil {
		return fmt.Errorf("read known sources: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var key sourceKey
		if err := rows.Scan(&key.MessageID, &key.Revision); err != nil {
			return fmt.Errorf("read known sources: %w", err)
		}
		into[key] = true
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("read known sources: %w", err)
	}
	return nil
}

// record keeps keys as held, in one transaction.
func (k knownSources) record(ctx context.Context, chatKey string, keys []sourceKey) error {
	if len(keys) == 0 {
		return nil
	}
	txn, err := k.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin known sources: %w", err)
	}
	defer txn.Rollback()
	for _, key := range keys {
		if _, err := txn.ExecContext(ctx, `INSERT OR IGNORE INTO sync_known_source (chat_key, message_id, revision)
			VALUES (?, ?, ?)`, chatKey, key.MessageID, key.Revision); err != nil {
			return fmt.Errorf("record known source: %w", err)
		}
	}
	if err := txn.Commit(); err != nil {
		return fmt.Errorf("commit known sources: %w", err)
	}
	return nil
}

// heldSources returns which of keys the owner's tenant holds: the device's
// record first, then the API for the rest, whose answers are recorded. A
// non-nil answer is the API's refusal, for the caller to map.
func (s *Service) heldSources(ctx context.Context, chatKey string, keys []sourceKey) (map[sourceKey]bool, *answer, error) {
	held, err := s.known.lookup(ctx, chatKey, keys)
	if err != nil {
		return nil, nil, err
	}
	ask := make([]sourceKey, 0, len(keys))
	asked := map[sourceKey]bool{}
	for _, key := range keys {
		if !held[key] && !asked[key] && askable(key) {
			asked[key] = true
			ask = append(ask, key)
		}
	}
	limit := s.cfg.Limits.SourceStatusMessages
	for start := 0; start < len(ask); start += limit {
		page := ask[start:min(start+limit, len(ask))]
		result, committed, err := s.api.sourceStatus(ctx, chatKey, page)
		if err != nil {
			return nil, nil, err
		}
		if result.Kind != "status" {
			return nil, &result, nil
		}
		found := []sourceKey{}
		for index, key := range page {
			if committed[index] {
				found = append(found, key)
				held[key] = true
			}
		}
		if err := s.known.record(ctx, chatKey, found); err != nil {
			return nil, nil, err
		}
	}
	return held, nil, nil
}
