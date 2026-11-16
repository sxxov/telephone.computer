-- name: Receipt :one
-- A window's receipt, which says it was processed.
SELECT chat_key, kind, space_id, messages, memories, committed_at FROM receipts WHERE window_key = @window_key;

-- name: ReceiptReplyable :many
-- The messages a window found to need a reply, in window order.
SELECT message_id FROM receipt_replyable WHERE window_key = @window_key ORDER BY position;

-- name: Processed :many
-- Which of a chat's messages, by id, were processed, at which revisions.
SELECT message_id, revision FROM processed WHERE chat_key = @chat_key AND message_id IN (sqlc.slice(ids));

-- name: Deleted :many
-- Which of a chat's messages, by id, their owner deleted.
SELECT message_id FROM deleted_sources WHERE chat_key = @chat_key AND message_id IN (sqlc.slice(ids));

-- name: ActiveMemories :many
-- A chat's active memories, which a window's extraction is shown the nearest of.
SELECT id, content, speaker, subject, source_start, vector FROM memories WHERE chat_key = @chat_key AND active = 1;

-- name: AddMemory :exec
INSERT INTO memories (id, chat_key, window_key, content, speaker, subject, source_start, source_end, vector, model,
  prompt, created_at)
VALUES (@id, @chat_key, @window_key, @content, @speaker, @subject, @source_start, @source_end, @vector, @model, @prompt,
  @created_at);

-- name: AddCitation :exec
INSERT INTO citations (memory_id, message_id, revision) VALUES (@memory_id, @message_id, @revision)
ON CONFLICT (memory_id, message_id) DO NOTHING;

-- name: Supersede :execrows
-- Turns a chat's prior memory inactive, as a new memory replaces it, and records which replaced it. A memory of another
-- chat is left alone, and the count is 0.
UPDATE memories SET active = 0 WHERE id = @superseded_id AND chat_key = @chat_key;

-- name: AddSupersession :exec
INSERT INTO supersessions (memory_id, superseded_id) VALUES (@memory_id, @superseded_id)
ON CONFLICT (memory_id, superseded_id) DO NOTHING;

-- name: AddProcessed :exec
INSERT INTO processed (chat_key, message_id, revision, failed) VALUES (@chat_key, @message_id, @revision, @failed)
ON CONFLICT (chat_key, message_id, revision) DO NOTHING;

-- name: AddReceipt :exec
INSERT INTO receipts (window_key, chat_key, kind, space_id, messages, memories, committed_at)
VALUES (@window_key, @chat_key, @kind, @space_id, @messages, @memories, @committed_at);

-- name: DropReceipt :exec
-- Deletes a window's receipt, with its replyable messages: a Remember's, every memory of which was deleted, before it
-- runs again.
DELETE FROM receipts WHERE window_key = @window_key;

-- name: AddReceiptReplyable :exec
INSERT INTO receipt_replyable (window_key, position, message_id) VALUES (@window_key, @position, @message_id);

-- name: AddDeleted :exec
-- Records a chat's message as deleted, from when it first was.
INSERT INTO deleted_sources (chat_key, message_id, deleted_at) VALUES (@chat_key, @message_id, @deleted_at)
ON CONFLICT (chat_key, message_id) DO NOTHING;

-- name: Citing :many
-- The chat's memories that cite any of its messages, by id, each with the message and the revision it read.
SELECT c.memory_id, c.message_id, c.revision FROM citations c JOIN memories m ON m.id = c.memory_id
WHERE m.chat_key = @chat_key AND c.message_id IN (sqlc.slice(ids));

-- name: CitingMemories :many
-- The chat's memories that cite any of its messages, by id, each once.
SELECT DISTINCT c.memory_id FROM citations c JOIN memories m ON m.id = c.memory_id
WHERE m.chat_key = @chat_key AND c.message_id IN (sqlc.slice(ids)) ORDER BY c.memory_id;

-- name: DeleteMemories :exec
-- Deletes memories, by id, with their citations and their supersessions either way.
DELETE FROM memories WHERE id IN (sqlc.slice(ids));

-- name: Invalidate :exec
-- Turns memories, by id, inactive, as an edit of a message they cite does (ME-3): they stay, as history, but ordinary
-- retrieval leaves them out.
UPDATE memories SET active = 0 WHERE id IN (sqlc.slice(ids));

-- name: Unsupersede :exec
-- Drops every supersession memories, by id, take part in, either way, as an edit invalidates them: such a memory
-- replaces nothing, and Reinstate, which reaches only what a supersession names, never makes it current again.
DELETE FROM supersessions WHERE EXISTS (
  SELECT 1 FROM memories m
  WHERE m.id IN (sqlc.slice(ids)) AND m.id IN (supersessions.memory_id, supersessions.superseded_id)
);

-- name: SupersededBy :many
-- The prior memories that memories superseded, by the superseding ones' ids, each once.
SELECT DISTINCT superseded_id FROM supersessions WHERE memory_id IN (sqlc.slice(ids)) ORDER BY superseded_id;

-- name: Reinstate :exec
-- Turns memories, by id, active again, each that no memory supersedes: once those that superseded it are deleted, or
-- invalidated (Unsupersede).
UPDATE memories SET active = 1
WHERE id IN (sqlc.slice(ids)) AND NOT EXISTS (SELECT 1 FROM supersessions s WHERE s.superseded_id = memories.id);

-- name: ClearChat :exec
-- Deletes every memory of a chat.
DELETE FROM memories WHERE chat_key = @chat_key;

-- name: ChatPage :many
-- A page of a chat's memories, by id, newest first: those before the cursor (created_at, id).
SELECT id FROM memories
WHERE chat_key = @chat_key AND (created_at < @created_at OR (created_at = @created_at AND id < @id))
ORDER BY created_at DESC, id DESC LIMIT @limit;

-- name: WindowMemories :many
-- The memories a window made, by id, as it wrote them.
SELECT id FROM memories WHERE window_key = @window_key ORDER BY rowid;

-- name: Extant :many
-- Which memories, by id, the file holds.
SELECT id FROM memories WHERE id IN (sqlc.slice(ids));

-- name: Memories :many
-- Memories, by id, as the API shows them: no vector, and no content yet (server/chats' composed).
SELECT id, chat_key, source_start, source_end, created_at, active FROM memories WHERE id IN (sqlc.slice(ids));

-- name: Citations :many
-- The messages memories cite, by the memories' ids.
SELECT memory_id, message_id, revision FROM citations WHERE memory_id IN (sqlc.slice(ids))
ORDER BY memory_id, message_id;

-- name: ReplacedBy :many
-- The memories that superseded memories, by the superseded ones' ids.
SELECT superseded_id, memory_id FROM supersessions WHERE superseded_id IN (sqlc.slice(ids))
ORDER BY superseded_id, memory_id;
