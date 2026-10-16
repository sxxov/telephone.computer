package sync

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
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

// rememberKeyPrefix starts the idempotency key of every remember item. The
// kind column's CHECK (upgrade 019) lists only the first four kinds, so a
// remember item is stored as a window row that this prefix tells apart; the
// queue maps it back to kindRemember when it reads it, and every lane's
// query keeps remember items and the others apart. When a later upgrade
// adds 'remember' to the CHECK, storedKind, kindOf and laneWhere are the
// only places that change.
const rememberKeyPrefix = "remember:"

// storedKind is the kind column's value for an item of kind.
func storedKind(kind itemKind) itemKind {
	if kind == kindRemember {
		return kindWindow
	}
	return kind
}

// kindOf is the kind of the item stored with this kind column value and key.
func kindOf(stored itemKind, key string) itemKind {
	if stored == kindWindow && strings.HasPrefix(key, rememberKeyPrefix) {
		return kindRemember
	}
	return stored
}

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
		VALUES (?, ?, ?, 'queued', 0, ?, ?)`, string(storedKind(kind)), chatKey, key, millis(due), string(encoded))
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
// arguments: the stored kinds of the lane's kinds, and whether the key
// marks a remember item.
func laneWhere(kinds lane) (string, []any) {
	marks, args, remember := "", make([]any, 0, len(kinds)), false
	for index, kind := range kinds {
		if index > 0 {
			marks += ","
		}
		marks += "?"
		args = append(args, string(storedKind(kind)))
		remember = remember || kind == kindRemember
	}
	marked := "0"
	if remember {
		marked = "1"
	}
	return `kind IN (` + marks + `) AND (substr(idempotency_key, 1, ` + fmt.Sprint(len(rememberKeyPrefix)) +
		`) = '` + rememberKeyPrefix + `') = ` + marked, args
}

// next returns the lane's first due item in plan order, or nil and the time
// the lane's next item is due (zero when none is queued).
func (q queue) next(ctx context.Context, kinds lane, now time.Time) (*item, time.Time, error) {
	where, args := laneWhere(kinds)
	var found item
	var payload string
	err := q.db.QueryRowContext(ctx, `SELECT id, kind, chat_key, idempotency_key, attempts, payload FROM sync_queue
		WHERE state = 'queued' AND `+where+` AND next_attempt_at <= ? ORDER BY id LIMIT 1`,
		append(args, millis(now))...).Scan(&found.ID, &found.Kind, &found.ChatKey, &found.Key, &found.Attempts, &payload)
	if err == nil {
		found.Kind = kindOf(found.Kind, found.Key)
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

// pendingFor reports whether a chat has queued items other than except.
func (q queue) pendingFor(ctx context.Context, chatKey string, except int64) (bool, error) {
	var pending bool
	err := q.db.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM sync_queue
		WHERE chat_key = ? AND state = 'queued' AND id != ?)`, chatKey, except).Scan(&pending)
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
}

func (q queue) counts(ctx context.Context) (queueCounts, error) {
	var counts queueCounts
	err := q.db.QueryRowContext(ctx, `SELECT
		COALESCE(sum(state = 'queued'), 0), COALESCE(sum(state = 'failed'), 0), COALESCE(sum(state = 'done'), 0),
		COALESCE(sum(state = 'queued' AND kind = 'history_run'), 0)
		FROM sync_queue`).Scan(&counts.Queued, &counts.Failed, &counts.Done, &counts.History)
	if err != nil {
		return queueCounts{}, fmt.Errorf("count sync items: %w", err)
	}
	return counts, nil
}
