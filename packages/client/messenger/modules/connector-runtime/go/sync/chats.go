package sync

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

// chatState is one sync_chat row: the chat's planned cursor, whether the API
// knows it, the upload lock it holds and when to ask for the lock again.
type chatState struct {
	Key            string
	Scope          localmatrix.ChatScope
	PlannedThrough int64
	Registered     bool
	LockGeneration int64
	LockExpiresAt  int64
	EligibleAfter  int64
	// ParkedFor says why EligibleAfter parks the chat: parkQuota when the funding
	// Space has no messages left, else the chat has no paid group (C46).
	ParkedFor string
	// HistoryAfter is when the chat's history items ask the API again after it
	// answered that history is paused (BP-04): a chat's history waits without
	// the chat, live windows included, waiting with it.
	HistoryAfter int64
}

// parkQuota is the parking reason of a chat whose Space has no messages left (C134).
const parkQuota = "quota_exhausted"

type chats struct {
	db *sql.DB
}

const chatColumns = `chat_key, network, account_id, portal_id, planned_through, registered,
	COALESCE(lock_generation, 0), COALESCE(lock_expires_at, 0), eligible_after, parked_for, history_after`

func scanChat(row interface{ Scan(...any) error }) (chatState, error) {
	var state chatState
	err := row.Scan(&state.Key, &state.Scope.Network, &state.Scope.AccountID, &state.Scope.PortalID,
		&state.PlannedThrough, &state.Registered, &state.LockGeneration, &state.LockExpiresAt, &state.EligibleAfter,
		&state.ParkedFor, &state.HistoryAfter)
	return state, err
}

// ensure returns a chat's row, creating it on first sight.
func (c chats) ensure(ctx context.Context, scope localmatrix.ChatScope) (chatState, error) {
	key := scope.Key()
	_, err := c.db.ExecContext(ctx, `INSERT OR IGNORE INTO sync_chat (chat_key, network, account_id, portal_id)
		VALUES (?, ?, ?, ?)`, key, scope.Network, scope.AccountID, scope.PortalID)
	if err != nil {
		return chatState{}, fmt.Errorf("record sync chat: %w", err)
	}
	state, found, err := c.read(ctx, key)
	if err == nil && !found {
		err = errors.New("sync chat row missing after insert")
	}
	return state, err
}

func (c chats) read(ctx context.Context, key string) (chatState, bool, error) {
	state, err := scanChat(c.db.QueryRowContext(ctx, `SELECT `+chatColumns+` FROM sync_chat WHERE chat_key = ?`, key))
	if errors.Is(err, sql.ErrNoRows) {
		return chatState{}, false, nil
	}
	if err != nil {
		return chatState{}, false, fmt.Errorf("read sync chat: %w", err)
	}
	return state, true, nil
}

// unregistered lists up to limit chats the API has not confirmed, first key first.
func (c chats) unregistered(ctx context.Context, limit int) ([]chatState, error) {
	rows, err := c.db.QueryContext(ctx, `SELECT `+chatColumns+` FROM sync_chat WHERE registered = 0
		ORDER BY chat_key LIMIT ?`, limit)
	if err != nil {
		return nil, fmt.Errorf("list unregistered sync chats: %w", err)
	}
	found := []chatState{}
	for rows.Next() {
		state, err := scanChat(rows)
		if err != nil {
			return nil, errors.Join(fmt.Errorf("scan sync chat: %w", err), rows.Close())
		}
		found = append(found, state)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return nil, fmt.Errorf("list unregistered sync chats: %w", err)
	}
	return found, nil
}

func (c chats) setRegistered(ctx context.Context, keys []string, registered bool) error {
	if len(keys) == 0 {
		return nil
	}
	args := make([]any, 0, len(keys)+1)
	args = append(args, registered)
	for _, key := range keys {
		args = append(args, key)
	}
	_, err := c.db.ExecContext(ctx, `UPDATE sync_chat SET registered = ? WHERE chat_key IN (?`+
		strings.Repeat(",?", len(keys)-1)+`)`, args...)
	if err != nil {
		return fmt.Errorf("record chat registration: %w", err)
	}
	return nil
}

// setLock records the upload lock the device holds, or none at generation 0.
func (c chats) setLock(ctx context.Context, key string, generation int64, expiresAt int64) error {
	var err error
	if generation == 0 {
		_, err = c.db.ExecContext(ctx, `UPDATE sync_chat SET lock_generation = NULL, lock_expires_at = NULL
			WHERE chat_key = ?`, key)
	} else {
		_, err = c.db.ExecContext(ctx, `UPDATE sync_chat SET lock_generation = ?, lock_expires_at = ?
			WHERE chat_key = ?`, generation, expiresAt, key)
	}
	if err != nil {
		return fmt.Errorf("record upload lock: %w", err)
	}
	return nil
}

// setEligibleAfter parks a chat until after, for reason ("" when no paid group funds it, else parkQuota).
func (c chats) setEligibleAfter(ctx context.Context, key string, after time.Time, reason string) error {
	_, err := c.db.ExecContext(ctx, `UPDATE sync_chat SET eligible_after = ?, parked_for = ? WHERE chat_key = ?`,
		millis(after), reason, key)
	if err != nil {
		return fmt.Errorf("record chat eligibility: %w", err)
	}
	return nil
}

// setActivity records the chat's activity key as of its latest plan, which the
// history lane takes the newest chats first by.
func (c chats) setActivity(ctx context.Context, key, activity string) error {
	_, err := c.db.ExecContext(ctx, `UPDATE sync_chat SET activity = ? WHERE chat_key = ? AND activity <> ?`, activity, key, activity)
	if err != nil {
		return fmt.Errorf("record chat activity: %w", err)
	}
	return nil
}

// advance moves the planned cursor in txn from `from` to `to`; it reports
// false when another pass moved it first.
func (c chats) advance(ctx context.Context, txn *sql.Tx, key string, from, to int64) (bool, error) {
	result, err := txn.ExecContext(ctx, `UPDATE sync_chat SET planned_through = ?
		WHERE chat_key = ? AND planned_through = ?`, to, key, from)
	if err != nil {
		return false, fmt.Errorf("advance planned cursor: %w", err)
	}
	changed, err := result.RowsAffected()
	if err != nil {
		return false, fmt.Errorf("advance planned cursor: %w", err)
	}
	return changed == 1, nil
}

// parkedCounts are the chats waiting on an answer the API gave, by what they wait for.
type parkedCounts struct {
	// NotEntitled chats no paid group funds right now.
	NotEntitled int64
	// QuotaExhausted chats whose Space has no messages left this period.
	QuotaExhausted int64
	// HistoryPaused chats whose history waits on a pause, live windows going on.
	HistoryPaused int64
}

func (c chats) parked(ctx context.Context, now time.Time) (parkedCounts, error) {
	var counts parkedCounts
	err := c.db.QueryRowContext(ctx, `SELECT
		COALESCE(sum(eligible_after > ?1 AND parked_for <> ?2), 0),
		COALESCE(sum(eligible_after > ?1 AND parked_for = ?2), 0),
		COALESCE(sum(history_after > ?1), 0) FROM sync_chat`, millis(now), parkQuota).
		Scan(&counts.NotEntitled, &counts.QuotaExhausted, &counts.HistoryPaused)
	if err != nil {
		return parkedCounts{}, fmt.Errorf("count parked chats: %w", err)
	}
	return counts, nil
}
