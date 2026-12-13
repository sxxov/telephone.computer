-- name: ReadReceipt :one
-- A window's receipt, which says it was processed.
SELECT chat_key, kind, space_id, messages, memories, committed_at FROM receipts WHERE window_key = @window_key;

-- name: ListReceiptReplyable :many
-- The messages a window found to need a reply, in window order.
SELECT message_id FROM receipt_replyable WHERE window_key = @window_key ORDER BY position;

-- name: ListProcessed :many
-- Which of a chat's messages, by id, were processed, at which revisions.
SELECT message_id, revision FROM processed WHERE chat_key = @chat_key AND message_id IN (sqlc.slice(ids));

-- name: ListDeleted :many
-- Which of a chat's messages, by id, their owner deleted.
SELECT message_id FROM deleted_sources WHERE chat_key = @chat_key AND message_id IN (sqlc.slice(ids));

-- name: ListActiveMemories :many
-- A chat's active memories, which a window's extraction is shown the nearest of.
SELECT id, content, speaker, subject, source_start, vector FROM memories WHERE chat_key = @chat_key AND active = 1;

-- name: AddMemory :exec
-- A memory, whose content is bound as a string: the column reads as a sensitive.Text, which has no Value method.
INSERT INTO memories (id, chat_key, window_key, content, speaker, subject, source_start, source_end, vector, model,
  prompt, created_at)
VALUES (@id, @chat_key, @window_key, CAST(@content AS TEXT), @speaker, @subject, @source_start, @source_end, @vector, @model, @prompt,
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

-- name: ListCiting :many
-- The chat's memories that cite any of its messages, by id, each with the message and the revision it read.
SELECT c.memory_id, c.message_id, c.revision FROM citations c JOIN memories m ON m.id = c.memory_id
WHERE m.chat_key = @chat_key AND c.message_id IN (sqlc.slice(ids));

-- name: ListCitingMemories :many
-- The chat's memories that cite any of its messages, by id, each once.
SELECT DISTINCT c.memory_id FROM citations c JOIN memories m ON m.id = c.memory_id
WHERE m.chat_key = @chat_key AND c.message_id IN (sqlc.slice(ids)) ORDER BY c.memory_id;

-- name: ListMarked :many
-- Which of a chat's messages, by id, an active memory cites, each once: the phone marks only what a current memory
-- reads, so a superseded or invalidated one marks nothing.
SELECT DISTINCT c.message_id FROM citations c JOIN memories m ON m.id = c.memory_id
WHERE m.chat_key = @chat_key AND m.active = 1 AND c.message_id IN (sqlc.slice(ids));

-- name: DeleteMemories :exec
-- Deletes memories, by id, with their citations and their supersessions either way.
DELETE FROM memories WHERE id IN (sqlc.slice(ids));

-- name: Invalidate :exec
-- Turns memories, by id, inactive for good, as an edit of a message they cite does (ME-3): they stay, as history, but
-- ordinary retrieval leaves them out, and Reinstate never makes them current again.
UPDATE memories SET active = 0, invalidated = 1 WHERE id IN (sqlc.slice(ids));

-- name: Unsupersede :exec
-- Drops the supersessions in which memories, by id, replace another, as an edit invalidates them: such a memory
-- replaces nothing. Those in which another replaces one of them stay, its Replaced by (ME-2).
DELETE FROM supersessions WHERE memory_id IN (sqlc.slice(ids));

-- name: ListSupersededBy :many
-- The prior memories that memories superseded, by the superseding ones' ids, each once.
SELECT DISTINCT superseded_id FROM supersessions WHERE memory_id IN (sqlc.slice(ids)) ORDER BY superseded_id;

-- name: Reinstate :exec
-- Turns memories, by id, active again, each that no memory supersedes and no edit invalidated: once those that
-- superseded it are deleted, or invalidated (Unsupersede).
UPDATE memories SET active = 1
WHERE id IN (sqlc.slice(ids)) AND invalidated = 0
  AND NOT EXISTS (SELECT 1 FROM supersessions s WHERE s.superseded_id = memories.id);

-- name: ClearChat :exec
-- Deletes every memory of a chat.
DELETE FROM memories WHERE chat_key = @chat_key;

-- name: ListChatPage :many
-- A page of a chat's memories, by id, newest first: those before the cursor (created_at, id).
SELECT id FROM memories
WHERE chat_key = @chat_key AND (created_at < @created_at OR (created_at = @created_at AND id < @id))
ORDER BY created_at DESC, id DESC LIMIT @limit;

-- name: ListWindowMemories :many
-- The memories a window made, by id, as it wrote them.
SELECT id FROM memories WHERE window_key = @window_key ORDER BY rowid;

-- name: ListExtant :many
-- Which memories, by id, the file holds.
SELECT id FROM memories WHERE id IN (sqlc.slice(ids));

-- name: ListMemories :many
-- Memories, by id, as the API shows them: their text, and no vector.
SELECT id, chat_key, content, source_start, source_end, created_at, active FROM memories WHERE id IN (sqlc.slice(ids));

-- name: ListCitations :many
-- The messages memories cite, by the memories' ids.
SELECT memory_id, message_id, revision FROM citations WHERE memory_id IN (sqlc.slice(ids))
ORDER BY memory_id, message_id;

-- name: ListReplacedBy :many
-- The memories that superseded memories, by the superseded ones' ids.
SELECT superseded_id, memory_id FROM supersessions WHERE superseded_id IN (sqlc.slice(ids))
ORDER BY superseded_id, memory_id;

-- name: ListMatchingMemories :many
-- Space search's BM25 candidates (RFC 7.5): the active memories of chats, a JSON array of chat keys, whose content
-- matches an FTS5 expression of tokenizer's, best first. Each row is matched with the expression of the format that
-- indexed it: source_match in a rebuild's open range, target_match outside it. The supplied range is the outer loop
-- of each CROSS JOIN, so an empty expression never opens the FTS5 cursor. Each side ranks by its own expression's
-- BM25, so the order can change during a rebuild and the limit can cut off different candidates.
WITH search_range AS (SELECT CAST(@cursor AS INTEGER) AS cursor, CAST(@high_water AS INTEGER) AS high_water),
matches AS (
  SELECT CAST(memory_fts.rowid AS INTEGER) AS memory_row, bm25(memory_fts) AS score
  FROM search_range AS r CROSS JOIN memory_fts
  WHERE CAST(@source_match AS TEXT) <> ''
    AND memory_fts.rowid > r.cursor AND memory_fts.rowid <= r.high_water
    AND memory_fts.text MATCH CAST(@source_match AS TEXT)
  UNION ALL
  SELECT CAST(memory_fts.rowid AS INTEGER) AS memory_row, bm25(memory_fts) AS score
  FROM search_range AS r CROSS JOIN memory_fts
  WHERE CAST(@target_match AS TEXT) <> ''
    AND (memory_fts.rowid <= r.cursor OR memory_fts.rowid > r.high_water)
    AND memory_fts.text MATCH CAST(@target_match AS TEXT)
)
SELECT m.id, m.chat_key, m.content, m.source_start, m.vector FROM matches JOIN memories AS m ON m.rowid = matches.memory_row
WHERE m.active = 1 AND m.chat_key IN (SELECT c.value FROM json_each(CAST(@chats AS TEXT)) AS c)
ORDER BY matches.score, m.id LIMIT @limit;

-- name: SearchRebuildRows :many
SELECT CAST(rowid AS INTEGER) AS rowid FROM memories WHERE rowid > CAST(@cursor AS INTEGER) AND rowid <= CAST(@high_water AS INTEGER)
ORDER BY rowid LIMIT @batch_size;

-- name: DeleteSearchPostings :exec
-- memory_fts keeps what it indexed, so a delete by rowid removes the words of whichever format wrote them.
DELETE FROM memory_fts WHERE rowid > CAST(@cursor AS INTEGER) AND rowid <= CAST(@through AS INTEGER);

-- name: InsertSearchPostings :exec
INSERT INTO memory_fts (rowid, text)
SELECT rowid, searchtext_index_as(CAST(@format AS INTEGER), content) FROM memories
WHERE rowid > CAST(@cursor AS INTEGER) AND rowid <= CAST(@through AS INTEGER);

-- name: ListRecentMemories :many
-- Space search's candidates from the target's chat: its newest active memories.
SELECT id, chat_key, content, source_start, vector FROM memories WHERE chat_key = @chat_key AND active = 1
ORDER BY created_at DESC, id LIMIT @limit;

-- name: ListPeopleMemories :many
-- Space search's candidates about the same people: the newest active memories of chats, a JSON array of chat keys,
-- that people, a JSON array of sender refs, stated or are about.
SELECT id, chat_key, content, source_start, vector FROM memories
WHERE active = 1 AND chat_key IN (SELECT c.value FROM json_each(CAST(@chats AS TEXT)) AS c)
  AND (speaker IN (SELECT p.value FROM json_each(CAST(@people AS TEXT)) AS p)
    OR subject IN (SELECT p.value FROM json_each(CAST(@people AS TEXT)) AS p))
ORDER BY created_at DESC, id LIMIT @limit;
