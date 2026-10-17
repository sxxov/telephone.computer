package readmodel

import (
	"context"
	"database/sql"
	"fmt"
	"math"
	"strings"
)

// StarredQuery reads one page of a chat's starred messages, newest first.
type StarredQuery struct {
	Network string
	ChatKey string
	// Before is exclusive; zero reads from the newest message.
	Before int64
	Limit  int
}

// Starred is one page of a chat's starred messages and how many there are in
// all. More reports that older starred messages remain.
type Starred struct {
	Found  bool
	Count  int64
	Events []Event
	More   bool
}

// starredJoin selects a chat's starred message rows `e` that the source has
// not removed.
const starredWhere = `FROM local_event AS e JOIN local_star AS s ON s.network = e.network AND s.account_id = e.account_id
		AND s.portal_id = e.portal_id AND s.receiver_id = e.receiver_id AND s.message_id = e.message_id
	WHERE e.network = ? AND e.account_id = ? AND e.portal_id = ? AND e.receiver_id = ?
		AND e.revision_id IN ('', '0')
		AND NOT EXISTS (SELECT 1 FROM local_message_removal AS m
			WHERE m.network = e.network AND m.account_id = e.account_id AND m.portal_id = e.portal_id
				AND m.receiver_id = e.receiver_id AND m.message_id = e.message_id)`

// ReadStarred pages a chat's starred messages, as a timeline shows them.
func ReadStarred(ctx context.Context, db *sql.DB, query StarredQuery) (Starred, error) {
	if query.Limit < 1 || query.Before < 0 {
		return Starred{}, ErrInvalidQuery
	}
	before := query.Before
	if before == 0 {
		before = math.MaxInt64
	}
	var page Starred
	err := readTx(ctx, db, func(txn *sql.Tx) error {
		chat, found, err := readChat(ctx, txn, query.Network, query.ChatKey)
		if err != nil || !found {
			return err
		}
		page.Found = true
		args := []any{query.Network, chat.accountID, chat.portalID, chat.receiverID}
		if err := txn.QueryRowContext(ctx, `SELECT COUNT(*) `+starredWhere, args...).Scan(&page.Count); err != nil {
			return fmt.Errorf("count starred messages: %w", err)
		}
		page.Events, err = readEvents(ctx, txn, `SELECT `+eventColumns+` `+starredWhere+` AND e.sequence < ?
			ORDER BY e.sequence DESC LIMIT ?`, append(args, before, query.Limit+1)...)
		return err
	})
	if err != nil {
		return Starred{}, err
	}
	if len(page.Events) > query.Limit {
		page.Events, page.More = page.Events[:query.Limit], true
	}
	return page, nil
}

// ReadStars says which of the named messages of a chat are starred.
func ReadStars(ctx context.Context, db *sql.DB, network, chatKey string, messageIDs []string) ([]string, bool, error) {
	if len(messageIDs) == 0 {
		return nil, false, ErrInvalidQuery
	}
	var starred []string
	var known bool
	err := readTx(ctx, db, func(txn *sql.Tx) error {
		chat, found, err := readChat(ctx, txn, network, chatKey)
		if err != nil || !found {
			return err
		}
		known = true
		args := []any{network, chat.accountID, chat.portalID, chat.receiverID}
		for _, id := range messageIDs {
			args = append(args, id)
		}
		rows, err := txn.QueryContext(ctx, `SELECT message_id FROM local_star WHERE network = ? AND account_id = ? AND portal_id = ?
			AND receiver_id = ? AND message_id IN (?`+strings.Repeat(", ?", len(messageIDs)-1)+`) ORDER BY message_id`, args...)
		if err != nil {
			return fmt.Errorf("read stars: %w", err)
		}
		defer rows.Close()
		for rows.Next() {
			var id string
			if err := rows.Scan(&id); err != nil {
				return err
			}
			starred = append(starred, id)
		}
		return rows.Err()
	})
	return starred, known, err
}
