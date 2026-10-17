package sync

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"time"
)

// The durable device queue (sync_queue, upgrade 019). A row is planned work
// for one chat: its payload holds descriptors only. The idempotency key
// makes planning the same work twice a no-op, and the row's state, attempts
// and next attempt time make retries survive a restart.

type itemKind string

const (
	kindWindow  itemKind = "window"
	kindHistory itemKind = "history_run"
	kindEdit    itemKind = "edit"
	kindDelete  itemKind = "delete"
	// kindRemember is a Remember this request's window (P3-18, remember.go).
	kindRemember itemKind = "remember"
)

// lane is a set of kinds one worker loop takes in id order: live work
// (windows, edits, deletes) never waits behind a history import, and a
// Remember this request, which the user is waiting on, waits behind neither.
type lane []itemKind

var (
	liveLane     = lane{kindWindow, kindEdit, kindDelete}
	historyLane  = lane{kindHistory}
	rememberLane = lane{kindRemember}
)

// rememberKeyPrefix starts the idempotency key of every remember item, so a
// request has one item however often the app reads it (remember.go). Upgrade
// 023 added 'remember' to the kind column's CHECK and moved the items that
// P3-18 stored as window rows (this prefix told them apart) to it.
const rememberKeyPrefix = "remember:"

type item struct {
	ID       int64
	Kind     itemKind
	ChatKey  string
	Key      string
	Attempts int
	Payload  json.RawMessage
}

// windowPayload is a live window: its descriptor and, once enqueued, its job.
type windowPayload struct {
	Descriptor descriptor `json:"descriptor"`
	Identity   string     `json:"identity"`
	JobID      string     `json:"jobId,omitempty"`
	// Checked: the window already leaves out the messages the owner's
	// tenant held when it was first enqueued (M3b), so it no longer changes.
	Checked bool `json:"checked,omitempty"`
}

// historyPayload is a planned history run and its coverage counts.
type historyPayload struct {
	Windows    []descriptor `json:"windows"`
	Discovered int64        `json:"discovered"`
	Fetched    int64        `json:"fetched"`
	// Committed counts the fetched messages left out because the owner's
	// tenant already held them; Checked says the windows leave them out (M3b).
	Committed int64 `json:"committed,omitempty"`
	Checked   bool  `json:"checked,omitempty"`
	// Done lists the run's job ids already streamed to the end.
	Done []string `json:"done,omitempty"`
	// Processed, Failed and Unavailable count the messages of the windows of
	// the jobs in Done, by how each job ended (M10): streamed to the end,
	// failed for good, or answered window_unavailable. They are saved with
	// Done, so a replay after a kill counts a job once.
	Processed   int64 `json:"processed,omitempty"`
	Failed      int64 `json:"failed,omitempty"`
	Unavailable int64 `json:"unavailable,omitempty"`
}

// changePayload is an edit or delete of one source message (P2-07, P2-13).
type changePayload struct {
	SourceMessageID string      `json:"sourceMessageId"`
	Kind            string      `json:"kind"`
	Revision        string      `json:"revision"`
	RevisionOrder   int64       `json:"revisionOrder,omitempty"`
	Digest          string      `json:"digest"`
	Window          *descriptor `json:"window,omitempty"`
	// EditSequence is the edit's own observation, the last event streamed.
	EditSequence int64  `json:"editSequence,omitempty"`
	JobID        string `json:"jobId,omitempty"`
}

type queue struct {
	db *sql.DB
}

func millis(value time.Time) int64 { return value.UnixMilli() }

// enqueue adds an item in txn unless one with its key exists.
func (q queue) enqueue(ctx context.Context, txn *sql.Tx, kind itemKind, chatKey, key string, payload any, due time.Time) error {
	_, err := q.enqueueOnce(ctx, txn, kind, chatKey, key, payload, due)
	return err
}

// enqueueOnce is enqueue that reports whether it added the item.
func (q queue) enqueueOnce(ctx context.Context, txn *sql.Tx, kind itemKind, chatKey, key string, payload any, due time.Time) (bool, error) {
	encoded, err := json.Marshal(payload)
	if err != nil {
		return false, fmt.Errorf("encode sync item: %w", err)
	}
	result, err := txn.ExecContext(ctx, `INSERT OR IGNORE INTO sync_queue
		(kind, chat_key, idempotency_key, state, attempts, next_attempt_at, payload)
		VALUES (?, ?, ?, 'queued', 0, ?, ?)`, string(kind), chatKey, key, millis(due), string(encoded))
	if err != nil {
		return false, fmt.Errorf("enqueue sync item: %w", err)
	}
	added, err := result.RowsAffected()
	if err != nil {
		return false, fmt.Errorf("enqueue sync item: %w", err)
	}
	return added == 1, nil
}

// laneWhere is the condition on sync_queue rows that a lane takes, and its
// arguments: the lane's kinds.
func laneWhere(kinds lane) (string, []any) {
	marks, args := "", make([]any, 0, len(kinds))
	for index, kind := range kinds {
		if index > 0 {
			marks += ","
		}
		marks += "?"
		args = append(args, string(kind))
	}
	return `kind IN (` + marks + `)`, args
}

// nextSQL is the query for a lane's first due item: in plan order, except the history lane, which takes
// the chats with the newest activity first and a chat's runs in plan order, so each chat's history still goes
// oldest first (BP-04).
func nextSQL(kinds lane, where string) string {
	if slices.Equal(kinds, historyLane) {
		return `SELECT q.id, q.kind, q.chat_key, q.idempotency_key, q.attempts, q.payload FROM sync_queue AS q
			LEFT JOIN sync_chat AS c ON c.chat_key = q.chat_key
			WHERE q.state = 'queued' AND q.` + where + ` AND q.next_attempt_at <= ?
			ORDER BY COALESCE(c.activity, '') DESC, q.id LIMIT 1`
	}
	return `SELECT id, kind, chat_key, idempotency_key, attempts, payload FROM sync_queue
		WHERE state = 'queued' AND ` + where + ` AND next_attempt_at <= ? ORDER BY id LIMIT 1`
}

// next returns the lane's first due item, or nil and the time the lane's next
// item is due (zero when none is queued).
func (q queue) next(ctx context.Context, kinds lane, now time.Time) (*item, time.Time, error) {
	where, args := laneWhere(kinds)
	var found item
	var payload string
	err := q.db.QueryRowContext(ctx, nextSQL(kinds, where), append(args, millis(now))...).
		Scan(&found.ID, &found.Kind, &found.ChatKey, &found.Key, &found.Attempts, &payload)
	if err == nil {
		found.Payload = json.RawMessage(payload)
		return &found, time.Time{}, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return nil, time.Time{}, fmt.Errorf("read next sync item: %w", err)
	}
	var due sql.NullInt64
	err = q.db.QueryRowContext(ctx, `SELECT min(next_attempt_at) FROM sync_queue
		WHERE state = 'queued' AND `+where, args...).Scan(&due)
	if err != nil {
		return nil, time.Time{}, fmt.Errorf("read next sync due time: %w", err)
	}
	if !due.Valid {
		return nil, time.Time{}, nil
	}
	return nil, time.UnixMilli(due.Int64), nil
}

// save replaces an item's payload, such as the job id the API returned.
func (q queue) save(ctx context.Context, id int64, payload any) error {
	encoded, err := json.Marshal(payload)
	if err != nil {
		return fmt.Errorf("encode sync item: %w", err)
	}
	_, err = q.db.ExecContext(ctx, `UPDATE sync_queue SET payload = ? WHERE id = ? AND state = 'queued'`, string(encoded), id)
	if err != nil {
		return fmt.Errorf("save sync item: %w", err)
	}
	return nil
}

func (q queue) finish(ctx context.Context, id int64, state string) error {
	_, err := q.db.ExecContext(ctx, `UPDATE sync_queue SET state = ? WHERE id = ? AND state = 'queued'`, state, id)
	if err != nil {
		return fmt.Errorf("finish sync item: %w", err)
	}
	return nil
}

// postpone moves an item to a later attempt without counting a failure, such
// as while another device holds the chat's upload lock.
func (q queue) postpone(ctx context.Context, id int64, due time.Time) error {
	_, err := q.db.ExecContext(ctx, `UPDATE sync_queue SET next_attempt_at = ? WHERE id = ? AND state = 'queued'`, millis(due), id)
	if err != nil {
		return fmt.Errorf("postpone sync item: %w", err)
	}
	return nil
}

// backoff is the delay before attempt number attempts+1.
func backoff(attempts int) time.Duration {
	delay := retryBase
	for range attempts {
		delay *= 2
		if delay >= retryMax {
			return retryMax
		}
	}
	return delay
}

// retry counts a failed attempt and schedules the next one with backoff, or
// marks the item failed after maxAttempts. It reports whether the item failed.
func (q queue) retry(ctx context.Context, current *item, now time.Time, after time.Duration) (bool, error) {
	attempts := current.Attempts + 1
	if attempts >= maxAttempts {
		return true, q.finish(ctx, current.ID, "failed")
	}
	delay := max(backoff(current.Attempts), after)
	_, err := q.db.ExecContext(ctx, `UPDATE sync_queue SET attempts = ?, next_attempt_at = ?
		WHERE id = ? AND state = 'queued'`, attempts, millis(now.Add(delay)), current.ID)
	if err != nil {
		return false, fmt.Errorf("retry sync item: %w", err)
	}
	return false, nil
}

// pendingFor reports whether a chat has queued items other than except. A history item parked on a
// pause (BP-04) is not pending: it does not keep the chat's upload lock from another device.
func (q queue) pendingFor(ctx context.Context, chatKey string, except int64, now time.Time) (bool, error) {
	var pending bool
	err := q.db.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM sync_queue AS item
		WHERE item.chat_key = ? AND item.state = 'queued' AND item.id != ?
			AND NOT (item.kind = 'history_run' AND EXISTS (SELECT 1 FROM sync_chat AS chat
				WHERE chat.chat_key = item.chat_key AND chat.history_after > ?)))`,
		chatKey, except, millis(now)).Scan(&pending)
	if err != nil {
		return false, fmt.Errorf("read pending sync items: %w", err)
	}
	return pending, nil
}

// postponeChat moves a chat's due items to due, as when no group funds it.
func (q queue) postponeChat(ctx context.Context, chatKey string, due time.Time) error {
	_, err := q.db.ExecContext(ctx, `UPDATE sync_queue SET next_attempt_at = max(next_attempt_at, ?)
		WHERE chat_key = ? AND state = 'queued'`, millis(due), chatKey)
	if err != nil {
		return fmt.Errorf("postpone chat sync items: %w", err)
	}
	return nil
}

// queueCounts are the queue's totals for the status.
type queueCounts struct {
	Queued, Failed, Done, History int64
	// Due counts the queued items ready to work at the time asked, the one in progress included:
	// items waiting out a backoff, another device's lock or a parking are not.
	Due int64
}

func (q queue) counts(ctx context.Context, now time.Time) (queueCounts, error) {
	var counts queueCounts
	err := q.db.QueryRowContext(ctx, `SELECT
		COALESCE(sum(state = 'queued'), 0), COALESCE(sum(state = 'failed'), 0), COALESCE(sum(state = 'done'), 0),
		COALESCE(sum(state = 'queued' AND kind = 'history_run'), 0),
		COALESCE(sum(state = 'queued' AND next_attempt_at <= ?), 0)
		FROM sync_queue`, millis(now)).Scan(&counts.Queued, &counts.Failed, &counts.Done, &counts.History, &counts.Due)
	if err != nil {
		return queueCounts{}, fmt.Errorf("count sync items: %w", err)
	}
	return counts, nil
}
