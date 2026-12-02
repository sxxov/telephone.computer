-- name: ReadAccessEpoch :one
-- A Space's access epoch.
SELECT access_epoch FROM spaces WHERE id = @space_id;

-- name: ListChatEpochs :many
-- The epochs of an owner's chats, by key, that have moved: a chat with no row is at 0.
SELECT chat_key, epoch FROM chat_epochs WHERE owner_id = @owner_id AND chat_key IN (sqlc.slice(chats));

-- name: ListTargetRev :many
-- A target's rev, once it has moved: no row is rev 0.
SELECT rev FROM target_revs WHERE owner_id = @owner_id AND chat_key = @chat_key AND message_id = @message_id;

-- name: BumpChat :exec
INSERT INTO chat_epochs (owner_id, chat_key, epoch) VALUES (@owner_id, @chat_key, 1)
ON CONFLICT (owner_id, chat_key) DO UPDATE SET epoch = epoch + 1;

-- name: BumpTarget :exec
INSERT INTO target_revs (owner_id, chat_key, message_id, rev) VALUES (@owner_id, @chat_key, @message_id, 1)
ON CONFLICT (owner_id, chat_key, message_id) DO UPDATE SET rev = rev + 1;

-- name: ListValidRow :many
-- A key's row while it is valid (RFC 7.6): the Space's access epoch, the target's rev and the epoch of every chat it
-- depends on are those it recorded. One query of control.db, with no tenant reads.
SELECT c.id FROM suggestion_cache AS c
JOIN spaces AS s ON s.id = c.space_id
WHERE c.space_id = @space_id AND c.owner_id = @owner_id AND c.chat_key = @chat_key AND c.message_id = @message_id
  AND c.model = @model AND c.prompt = @prompt
  AND c.access_epoch = s.access_epoch
  AND c.target_rev = coalesce((SELECT t.rev FROM target_revs AS t
    WHERE t.owner_id = c.owner_id AND t.chat_key = c.chat_key AND t.message_id = c.message_id), 0)
  AND NOT EXISTS (SELECT 1 FROM suggestion_dependencies AS d
    LEFT JOIN chat_epochs AS e ON e.owner_id = d.owner_id AND e.chat_key = d.chat_key
    WHERE d.cache_id = c.id AND d.chat_epoch != coalesce(e.epoch, 0));

-- name: ListOptions :many
-- A row's options, in order.
SELECT text, memories FROM suggestion_options WHERE cache_id = @cache_id ORDER BY position;

-- name: ListGeneration :many
-- The generation that wrote a key's row, valid or not.
SELECT id, generation FROM suggestion_cache
WHERE space_id = @space_id AND owner_id = @owner_id AND chat_key = @chat_key AND message_id = @message_id
  AND model = @model AND prompt = @prompt;

-- name: DropRow :exec
-- Deletes a row, with its dependencies and options.
DELETE FROM suggestion_cache WHERE id = @id;

-- name: AddRow :one
INSERT INTO suggestion_cache (space_id, owner_id, chat_key, message_id, model, prompt, access_epoch, target_rev,
  generation, written_at)
VALUES (@space_id, @owner_id, @chat_key, @message_id, @model, @prompt, @access_epoch, @target_rev, @generation,
  @written_at)
RETURNING id;

-- name: AddDependency :exec
INSERT INTO suggestion_dependencies (cache_id, owner_id, chat_key, memory_id, chat_epoch)
VALUES (@cache_id, @owner_id, @chat_key, @memory_id, @chat_epoch)
ON CONFLICT (cache_id, owner_id, chat_key, memory_id) DO NOTHING;

-- name: AddOption :exec
INSERT INTO suggestion_options (cache_id, position, text, memories) VALUES (@cache_id, @position, @text, @memories);

-- name: Expire :execrows
-- Deletes every row written before an instant, with its dependencies and options: what a restore that began then
-- brought back.
DELETE FROM suggestion_cache WHERE written_at < @before;
