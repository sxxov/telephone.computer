-- name: ScheduleDeferred :exec
-- Schedules work, in the transaction that decides it. A row of the same kind and key is replaced by a new one, with a
-- new id and no attempts, which first falls due when it is due.
INSERT OR REPLACE INTO deferred (kind, key, due_at, first_due_at, payload)
VALUES (sqlc.arg(kind), sqlc.arg(key), sqlc.arg(due_at), sqlc.arg(due_at), sqlc.arg(payload));

-- name: ReadDeferredSummary :one
-- When the earliest work is due, and when the oldest first fell due, in Unix milliseconds; each 0 when there is none.
-- Each is one index lookup, so an idle ticker costs this query alone, once per deferred.Interval.
SELECT
  CAST(coalesce((SELECT min(due_at) FROM deferred), 0) AS INTEGER) AS next_due_at,
  CAST(coalesce((SELECT min(first_due_at) FROM deferred), 0) AS INTEGER) AS first_due_at;

-- name: ListDueDeferred :many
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

-- name: ListDeletedUsers :many
-- Every deleted account, for the boot to erase what a restore brought back.
SELECT user_id FROM deletion_log ORDER BY user_id;

-- name: ListUnfinishedDeletions :many
-- The deleted accounts whose erasure has not finished, for the boot to re-queue.
SELECT user_id FROM deletion_log WHERE finished_at = 0 ORDER BY user_id;

-- name: FinishDeletion :exec
-- Marks a deleted account's erasure finished, once its last step has run. Marking it again keeps the first time.
UPDATE deletion_log SET finished_at = @finished_at WHERE user_id = @user_id AND finished_at = 0;

-- name: ListUserChatKeys :many
-- Every chat an account registered, by its key, for its erasure to capture before the deletion's cascade takes them.
SELECT chat_key FROM chats WHERE owner_id = ? ORDER BY chat_key;

-- name: DeleteUser :exec
-- Deletes an account's users row, in the transaction that logs its deletion. The cascade takes the rest of what
-- control.db holds of it: its devices with their sessions and push registrations, its memberships and their
-- assignments, its subscriptions, windows and state.
DELETE FROM users WHERE id = @id;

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

-- name: FindUserBySubject :one
SELECT id FROM users WHERE provider = @provider AND subject = @subject;

-- name: AddDevice :exec
INSERT INTO devices (id, user_id, session, platform, model, signed_in_at)
VALUES (@id, @user_id, @session, @platform, @model, @signed_in_at);

-- name: FindSessionDevice :one
-- The device, and its user, whose session has this digest: the session check before every call.
SELECT id, user_id FROM devices WHERE session = @session;

-- name: ListUserDevices :many
-- A user's signed-in devices, oldest first.
SELECT id, platform, model, signed_in_at FROM devices WHERE user_id = @user_id ORDER BY signed_in_at, id;

-- name: RevokeDevice :exec
-- Signs a user's device out: its session ends with the row, and its push registration goes with it.
DELETE FROM devices WHERE id = @id AND user_id = @user_id;

-- name: CheckPushTokenProven :one
-- Whether the device holds the gateway token, having proven it.
SELECT EXISTS (
  SELECT 1 FROM push_registrations WHERE device_id = @device_id AND gateway = @gateway AND token = @token
) AS proven;

-- name: CheckDeviceSignedIn :one
-- Whether the device is still signed in.
SELECT EXISTS (SELECT 1 FROM devices WHERE id = @id) AS signed_in;

-- name: TakePushToken :exec
-- Takes a proven gateway token from every other device that held it, any user's, and their linked accounts' endpoints
-- with it.
DELETE FROM push_registrations WHERE gateway = @gateway AND token = @token AND device_id != @device_id;

-- name: SetPushRegistration :execrows
-- Sets the token a device proved it holds, keeping its linked accounts' endpoints. No row is written when the device
-- has been signed out.
INSERT INTO push_registrations (device_id, gateway, token)
SELECT d.id, @gateway, @token FROM devices AS d WHERE d.id = @device_id
ON CONFLICT (device_id) DO UPDATE SET gateway = excluded.gateway, token = excluded.token;

-- name: CountPushLinkedAccounts :one
-- How many linked accounts' endpoints a device keeps.
SELECT count(*) AS kept FROM push_linked_accounts WHERE device_id = @device_id;

-- name: DeleteUnlistedPushLinkedAccounts :exec
-- Deletes a device's endpoints of every linked account not in the JSON array of references; an empty array deletes
-- them all. The device's registration stays. The list travels as JSON through json_each, not sqlc.slice, which writes an
-- empty list as NULL, and NOT IN (NULL) deletes nothing; without the CAST sqlc types the parameter interface{}.
DELETE FROM push_linked_accounts
WHERE device_id = @device_id AND linked_account NOT IN (SELECT j.value FROM json_each(CAST(@references AS TEXT)) AS j);

-- name: SetPushLinkedAccount :exec
-- Gives a linked account on a device a new endpoint, replacing the one before. The write that calls it has just found
-- or set the device's registration, and control.db has one writer, so the row it references is there.
INSERT INTO push_linked_accounts (device_id, linked_account, secret, set_at)
VALUES (@device_id, @linked_account, @secret, @set_at)
ON CONFLICT (device_id, linked_account) DO UPDATE SET secret = excluded.secret, set_at = excluded.set_at;

-- name: AddSpace :exec
-- Adds a Space under an id authz.Check found no Space holds.
INSERT INTO spaces (id, name, plan, color, created_at) VALUES (@id, @name, @plan, @color, @created_at);

-- name: CheckSpaceExists :one
SELECT EXISTS (SELECT 1 FROM spaces WHERE id = @id) AS held;

-- name: GrantEntitlement :exec
-- Gives a Space a paid period with no end, as the payment bypass does each new Space. A Space paid for already keeps
-- its period.
INSERT INTO entitlements (space_id, until) VALUES (@space_id, NULL) ON CONFLICT (space_id) DO NOTHING;

-- name: BumpStateVersion :exec
-- Moves a user's state version to now, in Unix microseconds, or one past the version before should that be later.
INSERT INTO state_versions (user_id, version) VALUES (@user_id, @now)
ON CONFLICT (user_id) DO UPDATE SET version = max(excluded.version, state_versions.version + 1);

-- name: ReadStateVersion :one
SELECT version FROM state_versions WHERE user_id = @user_id;

-- name: ReadSpacePlan :one
SELECT plan FROM spaces WHERE id = @id;

-- name: ReadSpaceUsage :one
-- The messages a Space funded in the period that began at period, 0 before its first.
SELECT CAST(coalesce((SELECT messages FROM space_usage WHERE space_id = @space_id AND period = @period), 0) AS INTEGER)
AS messages;

-- name: CountSpaceUsage :exec
-- Counts messages a window processed against its funding Space's period. A Space deleted since counts nothing.
INSERT INTO space_usage (space_id, period, messages)
SELECT @space_id, @period, @messages WHERE EXISTS (SELECT 1 FROM spaces WHERE id = @space_id)
ON CONFLICT (space_id, period) DO UPDATE SET messages = space_usage.messages + excluded.messages;

-- name: ReadWindowCommitted :one
-- When a window's effects were applied, in Unix milliseconds, 0 while they are not.
SELECT CAST(coalesce((SELECT committed_at FROM committed_windows WHERE user_id = @user_id AND window_key = @window_key),
  0) AS INTEGER) AS committed_at;

-- name: CommitWindow :execrows
-- Records a window's effects as applied, in the transaction that applies them. A window applied already writes no row,
-- so its effects are applied again by no retry, replay or restore.
INSERT INTO committed_windows (user_id, window_key, committed_at) VALUES (@user_id, @window_key, @committed_at)
ON CONFLICT (user_id, window_key) DO NOTHING;

-- name: SetUserEmail :execrows
-- Keeps the digest of the email a user signed in with, or none. No row is written when it is the one kept already.
UPDATE users SET email_digest = @email_digest WHERE id = @id AND email_digest != @email_digest;

-- name: ListUsersByEmail :many
-- The users who last signed in with an email, by its digest: none while nobody did.
SELECT id FROM users WHERE email_digest = @email_digest AND email_digest != '';

-- name: RenameSpace :execrows
UPDATE spaces SET name = @name WHERE id = @id AND name != @name;

-- name: RecolorSpace :execrows
UPDATE spaces SET color = @color WHERE id = @id AND color != @color;

-- name: PauseHistory :execrows
-- Pauses or resumes a Space's memory import. No row is written when it is so already.
UPDATE spaces SET history_paused = @paused WHERE id = @id AND history_paused != @paused;

-- name: ContinueHistory :exec
UPDATE spaces SET history_continued_at = @at WHERE id = @id;

-- name: Invite :exec
-- Invites an address to a Space until expires_at. Inviting it again renews the invite, which keeps its id.
INSERT INTO space_invites (id, space_id, email, email_digest, invited_at, expires_at)
VALUES (@id, @space_id, @email, @email_digest, @invited_at, @expires_at)
ON CONFLICT (space_id, email_digest) DO UPDATE SET
  email = excluded.email, invited_at = excluded.invited_at, expires_at = excluded.expires_at;

-- name: RevokeInvite :many
-- Withdraws an invite of a Space, answering the digest of the address it was to: none when it has gone already.
DELETE FROM space_invites WHERE id = @id AND space_id = @space_id RETURNING email_digest;

-- name: FindLiveInvite :one
-- The Space of a live invite to the email a user last signed in with.
SELECT i.space_id FROM space_invites AS i
JOIN users AS u ON u.email_digest = i.email_digest
WHERE i.id = @id AND u.id = @user_id AND u.email_digest != '' AND i.expires_at > CAST(@now AS INTEGER);

-- name: TakeInvites :exec
-- Drops a Space's invites to the email a user last signed in with, once they are a member.
DELETE FROM space_invites
WHERE space_id = @space_id
  AND email_digest = (SELECT u.email_digest FROM users AS u WHERE u.id = @user_id AND u.email_digest != '');

-- name: SetLink :exec
-- Gives a Space its invite link, replacing the one before.
INSERT INTO space_links (space_id, token, expires_at) VALUES (@space_id, @token, @expires_at)
ON CONFLICT (space_id) DO UPDATE SET token = excluded.token, expires_at = excluded.expires_at;

-- name: RevokeLink :execrows
DELETE FROM space_links WHERE space_id = @space_id;

-- name: LinkSpace :one
-- The Space a live invite link is for, by the digest of its token.
SELECT s.id, s.name FROM space_links AS l JOIN spaces AS s ON s.id = l.space_id
WHERE l.token = @token AND l.expires_at > CAST(@now AS INTEGER);

-- name: AddJoinRequest :execrows
-- Asks to join a Space. Asking again keeps the time of the first request, and no row is written.
INSERT INTO space_join_requests (space_id, user_id, requested_at) VALUES (@space_id, @user_id, @requested_at)
ON CONFLICT (space_id, user_id) DO NOTHING;

-- name: DropJoinRequest :execrows
DELETE FROM space_join_requests WHERE space_id = @space_id AND user_id = @user_id;

-- name: RegisterChat :exec
-- Registers a chat of a user's. One registered already keeps its first registration, and no row is written.
INSERT INTO chats (owner_id, chat_key, canonical_id, registered_at)
VALUES (@owner_id, @chat_key, @canonical_id, @registered_at)
ON CONFLICT (owner_id, chat_key) DO NOTHING;

-- name: ScheduleDeferredUnlessPending :exec
-- Schedules work unless the same kind and key is pending, claimed or not, which then stands with its payload.
INSERT INTO deferred (kind, key, due_at, first_due_at, payload)
VALUES (sqlc.arg(kind), sqlc.arg(key), sqlc.arg(due_at), sqlc.arg(due_at), sqlc.arg(payload))
ON CONFLICT (kind, key) DO NOTHING;

-- name: ScheduleDeferredOnce :execrows
-- Schedules work unless the same kind and key is pending and not yet claimed, which then serves for it. Work already
-- claimed, in flight or backing off, is replaced by a row with a new id, so the ticker, which finishes work by id,
-- keeps the new row; it keeps when the work first fell due, so work that keeps failing ages.
INSERT OR REPLACE INTO deferred (kind, key, due_at, first_due_at, payload)
SELECT @kind, @key, @due_at,
  coalesce((SELECT d.first_due_at FROM deferred AS d WHERE d.kind = @kind AND d.key = @key), @due_at), @payload
WHERE NOT EXISTS (SELECT 1 FROM deferred AS d WHERE d.kind = @kind AND d.key = @key AND d.attempts = 0);

-- name: ReadDeviceRungAt :one
-- When the doorbell for the server's own changes to a device was last due.
SELECT rung_at FROM push_registrations WHERE device_id = @device_id;

-- name: SetDeviceRungAt :exec
-- Records when the doorbell for the server's own changes to a device was last due.
UPDATE push_registrations SET rung_at = @rung_at WHERE device_id = @device_id;

-- name: CheckPushLinkedAccount :one
-- Whether a linked account has a web push endpoint on a device, which a doorbell for it needs.
SELECT EXISTS (
  SELECT 1 FROM push_linked_accounts WHERE device_id = @device_id AND linked_account = @linked_account
) AS has_endpoint;

-- name: ListRegisteredDevices :many
-- A user's devices that the server rings.
SELECT p.device_id FROM push_registrations AS p JOIN devices AS d ON d.id = p.device_id WHERE d.user_id = @user_id;

-- name: FindPushLinkedAccountBySecret :one
-- The linked account whose web push endpoint's secret has this digest: the push relay's one lookup.
SELECT device_id, linked_account FROM push_linked_accounts WHERE secret = @secret;

-- name: ReadPushRegistration :one
-- Where a device is rung.
SELECT gateway, token FROM push_registrations WHERE device_id = @device_id;

-- name: DropPushToken :exec
-- Drops a device's registration once its gateway takes no install with the token, unless the device has set another
-- since; its linked accounts' endpoints go with it.
DELETE FROM push_registrations WHERE device_id = @device_id AND gateway = @gateway AND token = @token;

-- name: RecordUsage :exec
-- Records one model call's usage, which names no user.
INSERT INTO usage_ledger (at, task, model, outcome, known, input_tokens, cached_tokens, output_tokens, reasoning_tokens,
  cost_micros)
VALUES (@at, @task, @model, @outcome, @known, @input_tokens, @cached_tokens, @output_tokens, @reasoning_tokens,
  @cost_micros);
