-- name: ListChatEpochs :many
-- The epochs of an owner's chats, by key, that have moved, with how many invalidations of each are in flight: a chat
-- with no row is at 0, with none.
SELECT chat_key, epoch, pending FROM chat_epochs WHERE owner_id = @owner_id AND chat_key IN (sqlc.slice(chats));

-- name: ListTargetRev :many
-- A target's rev, once it has moved, with how many invalidations of it are in flight: no row is rev 0, with none.
SELECT rev, pending FROM target_revs WHERE canonical_id = @canonical_id AND message_id = @message_id;

-- name: BeginChat :exec
-- Moves a chat's epoch and counts one more invalidation of it in flight.
INSERT INTO chat_epochs (owner_id, chat_key, epoch, pending) VALUES (@owner_id, @chat_key, 1, 1)
ON CONFLICT (owner_id, chat_key) DO UPDATE SET epoch = epoch + 1, pending = pending + 1;

-- name: BeginTarget :exec
-- Moves a target's rev and counts one more invalidation of it in flight.
INSERT INTO target_revs (canonical_id, message_id, rev, pending) VALUES (@canonical_id, @message_id, 1, 1)
ON CONFLICT (canonical_id, message_id) DO UPDATE SET rev = rev + 1, pending = pending + 1;

-- name: FinishChat :exec
-- Moves a chat's epoch again and counts one invalidation of it fewer in flight.
UPDATE chat_epochs SET epoch = epoch + 1, pending = pending - 1 WHERE owner_id = @owner_id AND chat_key = @chat_key;

-- name: FinishTarget :exec
-- Moves a target's rev again and counts one invalidation of it fewer in flight.
UPDATE target_revs SET rev = rev + 1, pending = pending - 1
WHERE canonical_id = @canonical_id AND message_id = @message_id;

-- name: ListPendingChats :many
-- The chats an invalidation is counted in flight on.
SELECT owner_id, chat_key FROM chat_epochs WHERE pending > 0;

-- name: ListPendingTargets :many
-- The targets an invalidation is counted in flight on.
SELECT canonical_id, message_id FROM target_revs WHERE pending > 0;

-- name: EndChatInvalidations :exec
-- Moves a chat's epoch and counts nothing in flight on it: what the Finishes an interrupted process never ran would
-- have left.
UPDATE chat_epochs SET epoch = epoch + 1, pending = 0 WHERE owner_id = @owner_id AND chat_key = @chat_key;

-- name: EndTargetInvalidations :exec
-- Moves a target's rev and counts nothing in flight on it.
UPDATE target_revs SET rev = rev + 1, pending = 0 WHERE canonical_id = @canonical_id AND message_id = @message_id;

-- name: DropChatRows :many
-- Deletes every row depending on a chat, as the asker's or as a memory's, with its chats, dependencies, options and
-- their memories, returning each row's Space.
DELETE FROM suggestion_cache
WHERE id IN (SELECT cache_id FROM suggestion_chats WHERE owner_id = @owner_id AND chat_key = @chat_key)
RETURNING space_id;

-- name: DropTargetRows :many
-- Deletes every row answering a target, returning each row's Space.
DELETE FROM suggestion_cache WHERE canonical_id = @canonical_id AND message_id = @message_id
RETURNING space_id;

-- name: ListValidRow :many
-- A key's row while its epochs hold (RFC 7.6): the target's rev and the epoch of every chat it depends on, the asker's
-- and each memory's, are those it recorded. One query of control.db, with no tenant reads; whether the reader is
-- granted its chats is authz's.
SELECT c.id FROM suggestion_cache AS c
WHERE c.space_id = @space_id AND c.canonical_id = @canonical_id AND c.message_id = @message_id
  AND c.model = @model AND c.prompt = @prompt
  AND c.target_rev = coalesce((SELECT t.rev FROM target_revs AS t
    WHERE t.canonical_id = c.canonical_id AND t.message_id = c.message_id), 0)
  AND NOT EXISTS (SELECT 1 FROM suggestion_chats AS d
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
-- Deletes a row, with its chats, its dependencies, its options and their memories.
DELETE FROM suggestion_cache WHERE id = @id;

-- name: AddRow :one
INSERT INTO suggestion_cache (space_id, canonical_id, message_id, model, prompt, target_rev, generation, written_at)
VALUES (@space_id, @canonical_id, @message_id, @model, @prompt, @target_rev, @generation, @written_at)
RETURNING id;

-- name: AddChat :exec
INSERT INTO suggestion_chats (cache_id, owner_id, chat_key, chat_epoch)
VALUES (@cache_id, @owner_id, @chat_key, @chat_epoch);

-- name: AddDependency :exec
INSERT INTO suggestion_dependencies (cache_id, owner_id, chat_key, memory_id)
VALUES (@cache_id, @owner_id, @chat_key, @memory_id)
ON CONFLICT (cache_id, owner_id, chat_key, memory_id) DO NOTHING;

-- name: AddOption :exec
-- An option, whose text is bound as a string: the column reads as a sensitive.Text, which has no Value method.
INSERT INTO suggestion_options (cache_id, position, text) VALUES (@cache_id, @position, CAST(@text AS TEXT));

-- name: AddOptionMemory :exec
INSERT INTO suggestion_option_memories (cache_id, position, owner_id, chat_key, memory_id)
VALUES (@cache_id, @position, @owner_id, @chat_key, @memory_id)
ON CONFLICT (cache_id, position, owner_id, chat_key, memory_id) DO NOTHING;

-- name: Expire :execrows
-- Deletes every row written before an instant, with its chats, dependencies and options: what a restore that began
-- then brought back.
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

-- name: ListDependencyChats :many
-- The chats, by owner and key, a row depends on, each once: the asker's, and each a memory it was shown came from.
-- What its reader must still be shared.
SELECT owner_id, chat_key FROM suggestion_chats WHERE cache_id = @cache_id ORDER BY owner_id, chat_key;

-- name: ListSpaceDependencyChats :many
-- The chats of an owner's that a Space's rows depend on, each once: what a revocation of that owner's sharing there
-- asks authz about.
SELECT DISTINCT d.chat_key FROM suggestion_chats AS d
JOIN suggestion_cache AS c ON c.id = d.cache_id
WHERE c.space_id = @space_id AND d.owner_id = @owner_id
ORDER BY d.chat_key;

-- name: DropSpaceChatRows :exec
-- Deletes a Space's rows depending on an owner's chat, with their chats, dependencies, options and their memories. It
-- moves no epoch and no count: the rows of every other Space stand.
DELETE FROM suggestion_cache
WHERE space_id = @space_id
  AND id IN (SELECT cache_id FROM suggestion_chats WHERE owner_id = @owner_id AND chat_key = @chat_key);

-- name: DropOwnerRows :exec
-- Deletes every row depending on any chat of an owner's, as the asker's or as a memory's, with its chats, dependencies,
-- options and their memories.
DELETE FROM suggestion_cache
WHERE id IN (SELECT cache_id FROM suggestion_chats WHERE owner_id = @owner_id);

-- name: DropOwnerEpochs :exec
-- Deletes every chat epoch of an owner's.
DELETE FROM chat_epochs WHERE owner_id = @owner_id;
