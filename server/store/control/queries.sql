-- name: ScheduleDeferred :exec
-- Schedules work, in the transaction that decides it. A row of the same kind and key is replaced by a new one, with a
-- new id and no attempts.
INSERT OR REPLACE INTO deferred (kind, key, due_at, payload) VALUES (?, ?, ?, ?);

-- name: DueDeferred :many
-- The oldest work due by due_at, at most limit rows.
SELECT id, kind, key, attempts, payload FROM deferred WHERE due_at <= ? ORDER BY due_at, id LIMIT ?;

-- name: ClaimDeferred :execrows
-- Claims work before it runs: counts the attempt and sets when it is due again should it fail, or should the process
-- die while it runs. No row is claimed when the work has since been replaced, which gave it a new id.
UPDATE deferred SET attempts = attempts + 1, due_at = ? WHERE id = ?;

-- name: FinishDeferred :exec
DELETE FROM deferred WHERE id = ?;

-- name: LogDeletion :exec
-- Records a deleted account, in the transaction that deletes it. Logging it again keeps the first time.
INSERT INTO deletion_log (user_id, deleted_at) VALUES (?, ?) ON CONFLICT (user_id) DO NOTHING;

-- name: DeletedUsers :many
-- Every deleted account, for the boot to erase what a restore brought back.
SELECT user_id FROM deletion_log ORDER BY user_id;
