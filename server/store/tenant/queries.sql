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

-- name: AddReceiptReplyable :exec
INSERT INTO receipt_replyable (window_key, position, message_id) VALUES (@window_key, @position, @message_id);
