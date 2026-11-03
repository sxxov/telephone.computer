-- name: ScheduleDeferred :exec
-- Schedules work, in the transaction that decides it. A row of the same kind and key is replaced by a new one, with a
-- new id and no attempts.
INSERT OR REPLACE INTO deferred (kind, key, due_at, payload) VALUES (?, ?, ?, ?);

-- name: DueDeferred :many
-- The oldest work due by due_at, at most limit rows.
SELECT id, kind, key, attempts, payload FROM deferred WHERE due_at <= ? ORDER BY due_at, id LIMIT ?;

-- name: FinishDeferred :exec
DELETE FROM deferred WHERE id = ?;

-- name: RetryDeferred :exec
UPDATE deferred SET attempts = attempts + 1, due_at = ? WHERE id = ?;
