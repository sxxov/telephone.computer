-- name: ReadAccessEpoch :one
-- A Space's access epoch.
SELECT access_epoch FROM spaces WHERE id = @space_id;

-- name: ListChatEpochs :many
-- The epochs of an owner's chats, by key, that have moved: a chat with no row is at 0.
SELECT chat_key, epoch FROM chat_epochs WHERE owner_id = @owner_id AND chat_key IN (sqlc.slice(chats));

-- name: ListTargetRev :many
-- A target's rev, once it has moved: no row is rev 0.
SELECT rev FROM target_revs WHERE canonical_id = @canonical_id AND message_id = @message_id;

-- name: BumpChat :exec
INSERT INTO chat_epochs (owner_id, chat_key, epoch) VALUES (@owner_id, @chat_key, 1)
ON CONFLICT (owner_id, chat_key) DO UPDATE SET epoch = epoch + 1;

-- name: BumpTarget :exec
INSERT INTO target_revs (canonical_id, message_id, rev) VALUES (@canonical_id, @message_id, 1)
ON CONFLICT (canonical_id, message_id) DO UPDATE SET rev = rev + 1;

-- name: ListValidRow :many
-- A key's row while it is valid (RFC 7.6): the Space's access epoch, the target's rev and the epoch of every chat it
-- depends on are those it recorded. One query of control.db, with no tenant reads.
SELECT c.id FROM suggestion_cache AS c
JOIN spaces AS s ON s.id = c.space_id
WHERE c.space_id = @space_id AND c.canonical_id = @canonical_id AND c.message_id = @message_id
  AND c.model = @model AND c.prompt = @prompt
  AND c.access_epoch = s.access_epoch
  AND c.target_rev = coalesce((SELECT t.rev FROM target_revs AS t
    WHERE t.canonical_id = c.canonical_id AND t.message_id = c.message_id), 0)
  AND NOT EXISTS (SELECT 1 FROM suggestion_dependencies AS d
    LEFT JOIN chat_epochs AS e ON e.owner_id = d.owner_id AND e.chat_key = d.chat_key
    WHERE d.cache_id = c.id AND d.chat_epoch != coalesce(e.epoch, 0));

-- name: ListOptions :many
-- A row's options, in order.
SELECT position, text FROM suggestion_options WHERE cache_id = @cache_id ORDER BY position;

-- name: ListOptionMemories :many
-- The memories a row's options cite, by option.
SELECT position, owner_id, chat_key, memory_id FROM suggestion_option_memories WHERE cache_id = @cache_id
ORDER BY position, owner_id, chat_key, memory_id;

-- name: ListGeneration :many
-- The generation that wrote a key's row, valid or not.
SELECT id, generation FROM suggestion_cache
WHERE space_id = @space_id AND canonical_id = @canonical_id AND message_id = @message_id
  AND model = @model AND prompt = @prompt;

-- name: DropRow :exec
-- Deletes a row, with its dependencies, its options and their memories.
DELETE FROM suggestion_cache WHERE id = @id;

-- name: AddRow :one
INSERT INTO suggestion_cache (space_id, canonical_id, message_id, model, prompt, access_epoch, target_rev,
  generation, written_at)
VALUES (@space_id, @canonical_id, @message_id, @model, @prompt, @access_epoch, @target_rev, @generation, @written_at)
RETURNING id;

-- name: AddDependency :exec
INSERT INTO suggestion_dependencies (cache_id, owner_id, chat_key, memory_id, chat_epoch)
VALUES (@cache_id, @owner_id, @chat_key, @memory_id, @chat_epoch)
ON CONFLICT (cache_id, owner_id, chat_key, memory_id) DO NOTHING;

-- name: AddOption :exec
INSERT INTO suggestion_options (cache_id, position, text) VALUES (@cache_id, @position, @text);

-- name: AddOptionMemory :exec
INSERT INTO suggestion_option_memories (cache_id, position, owner_id, chat_key, memory_id)
VALUES (@cache_id, @position, @owner_id, @chat_key, @memory_id)
ON CONFLICT (cache_id, position, owner_id, chat_key, memory_id) DO NOTHING;

-- name: Expire :execrows
-- Deletes every row written before an instant, with its dependencies and options: what a restore that began then
-- brought back.
DELETE FROM suggestion_cache WHERE written_at < @before;

-- name: ListCanonicalID :many
-- The canonical id of an owner's chat, from its registration: none when it was never registered.
SELECT canonical_id FROM chats WHERE owner_id = @owner_id AND chat_key = @chat_key;

-- name: ListCopies :many
-- The chats, by owner and key, that are copies of a canonical chat.
SELECT owner_id, chat_key FROM chats WHERE canonical_id = @canonical_id;

-- name: AddReplyable :exec
-- Flags a message of a canonical chat as needing a reply; a flag already there stands.
INSERT INTO replyable (canonical_id, message_id) VALUES (@canonical_id, @message_id)
ON CONFLICT (canonical_id, message_id) DO NOTHING;

-- name: ListReplyable :many
-- Which of a canonical chat's messages are flagged.
SELECT message_id FROM replyable WHERE canonical_id = @canonical_id AND message_id IN (sqlc.slice(messages));
