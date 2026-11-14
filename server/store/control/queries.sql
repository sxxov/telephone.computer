-- name: ScheduleDeferred :exec
-- Schedules work, in the transaction that decides it. A row of the same kind and key is replaced by a new one, with a
-- new id and no attempts, which first falls due when it is due.
INSERT OR REPLACE INTO deferred (kind, key, due_at, first_due_at, payload)
VALUES (sqlc.arg(kind), sqlc.arg(key), sqlc.arg(due_at), sqlc.arg(due_at), sqlc.arg(payload));

-- name: DeferredSummary :one
-- When the earliest work is due, and when the oldest first fell due, in Unix milliseconds; each 0 when there is none.
-- Each is one index lookup, so an idle ticker costs this query alone, once per deferred.Interval.
SELECT
  CAST(coalesce((SELECT min(due_at) FROM deferred), 0) AS INTEGER) AS next_due_at,
  CAST(coalesce((SELECT min(first_due_at) FROM deferred), 0) AS INTEGER) AS first_due_at;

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

-- name: TakeSignInNonce :execrows
-- Records the nonce of a token signing in. No row is written when a token carrying it signed in before.
INSERT INTO sign_in_nonces (nonce, expires_at) VALUES (@nonce, @expires_at) ON CONFLICT (nonce) DO NOTHING;

-- name: ForgetSignInNonces :exec
-- Drops the nonces no token could carry past the checks any more.
DELETE FROM sign_in_nonces WHERE expires_at < @now;

-- name: AddUser :exec
-- Adds the person a provider's account names, unless they signed in before.
INSERT INTO users (id, provider, subject, created_at) VALUES (@id, @provider, @subject, @created_at)
ON CONFLICT (provider, subject) DO NOTHING;

-- name: UserBySubject :one
SELECT id FROM users WHERE provider = @provider AND subject = @subject;

-- name: AddDevice :exec
INSERT INTO devices (id, user_id, session, platform, model, signed_in_at)
VALUES (@id, @user_id, @session, @platform, @model, @signed_in_at);

-- name: SessionDevice :one
-- The device, and its user, whose session has this digest: the session check before every call.
SELECT id, user_id FROM devices WHERE session = @session;

-- name: UserDevices :many
-- A user's signed-in devices, oldest first.
SELECT id, platform, model, signed_in_at FROM devices WHERE user_id = @user_id ORDER BY signed_in_at, id;

-- name: RevokeDevice :exec
-- Signs a user's device out: its session ends with the row, and its push registration goes with it.
DELETE FROM devices WHERE id = @id AND user_id = @user_id;

-- name: ReleasePushToken :exec
-- Takes a gateway token from the user's other devices, so it rings only the device that sets it now. Another user's
-- device keeps it.
DELETE FROM push_registrations
WHERE gateway = @gateway AND token = @token AND device_id != @device_id
  AND device_id IN (SELECT id FROM devices WHERE user_id = @user_id);

-- name: PushTokenHeldElsewhere :one
-- Whether a device other than this one holds the gateway token.
SELECT EXISTS (
  SELECT 1 FROM push_registrations WHERE gateway = @gateway AND token = @token AND device_id != @device_id
) AS held;

-- name: SetPushRegistration :execrows
-- Sets a device's push registration. No row is written when the device has been signed out.
INSERT INTO push_registrations (device_id, gateway, token, secret)
SELECT d.id, @gateway, @token, @secret FROM devices AS d WHERE d.id = @device_id
ON CONFLICT (device_id) DO UPDATE SET gateway = excluded.gateway, token = excluded.token, secret = excluded.secret;

-- name: AddSpace :exec
-- Adds a Space under an id authz.Check found no Space holds.
INSERT INTO spaces (id, name, plan, created_at) VALUES (@id, @name, @plan, @created_at);

-- name: SpaceExists :one
SELECT EXISTS (SELECT 1 FROM spaces WHERE id = @id) AS held;

-- name: AddMember :exec
INSERT INTO space_members (space_id, user_id, role, joined_at) VALUES (@space_id, @user_id, @role, @joined_at);

-- name: AssignChat :execrows
-- Assigns a member's chat to a Space. A chat assigned already keeps the time it was first assigned, and no row is
-- written.
INSERT INTO space_assignments (space_id, owner_id, chat_key, assigned_at)
VALUES (@space_id, @owner_id, @chat_key, @assigned_at)
ON CONFLICT (space_id, owner_id, chat_key) DO NOTHING;

-- name: UnassignChat :execrows
DELETE FROM space_assignments WHERE space_id = @space_id AND owner_id = @owner_id AND chat_key = @chat_key;

-- name: SelectAllOn :execrows
-- Turns a member's Select All on. One that is on already keeps the time it was turned on, and no row is written.
UPDATE space_members SET select_all_since = @since
WHERE space_id = @space_id AND user_id = @user_id AND select_all_since = 0;

-- name: SelectAllOff :execrows
-- Turns a member's Select All off. No row is written when it is off.
UPDATE space_members SET select_all_since = 0
WHERE space_id = @space_id AND user_id = @user_id AND select_all_since != 0;

-- name: GrantEntitlement :exec
-- Gives a Space a paid period with no end, as the payment bypass does each new Space. A Space paid for already keeps its
-- period.
INSERT INTO entitlements (space_id, until) VALUES (@space_id, NULL) ON CONFLICT (space_id) DO NOTHING;

-- name: BumpStateVersion :exec
-- Moves a user's state version to now, in Unix microseconds, or one past the version before should that be later.
INSERT INTO state_versions (user_id, version) VALUES (@user_id, @now)
ON CONFLICT (user_id) DO UPDATE SET version = max(excluded.version, state_versions.version + 1);

-- name: StateVersion :one
SELECT version FROM state_versions WHERE user_id = @user_id;

-- name: SpacePlan :one
SELECT plan FROM spaces WHERE id = @id;

-- name: SpaceUsage :one
-- The messages a Space funded in the period that began at period, 0 before its first.
SELECT CAST(coalesce((SELECT messages FROM space_usage WHERE space_id = @space_id AND period = @period), 0) AS INTEGER)
AS messages;

-- name: CountSpaceUsage :exec
-- Counts messages a window processed against its funding Space's period. A Space deleted since counts nothing.
INSERT INTO space_usage (space_id, period, messages)
SELECT @space_id, @period, @messages WHERE EXISTS (SELECT 1 FROM spaces WHERE id = @space_id)
ON CONFLICT (space_id, period) DO UPDATE SET messages = space_usage.messages + excluded.messages;

-- name: WindowCommitted :one
-- When a window's effects were applied, in Unix milliseconds, 0 while they are not.
SELECT CAST(coalesce((SELECT committed_at FROM committed_windows WHERE user_id = @user_id AND window_key = @window_key),
  0) AS INTEGER) AS committed_at;

-- name: CommitWindow :execrows
-- Records a window's effects as applied, in the transaction that applies them. A window applied already writes no row,
-- so its effects are applied again by no retry, replay or restore.
INSERT INTO committed_windows (user_id, window_key, committed_at) VALUES (@user_id, @window_key, @committed_at)
ON CONFLICT (user_id, window_key) DO NOTHING;
