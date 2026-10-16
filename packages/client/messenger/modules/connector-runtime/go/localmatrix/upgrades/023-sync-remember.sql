-- v23: Let the sync queue hold Remember this items as their own kind (M13)
-- P3-18 stored a remember item as a window row whose idempotency key began
-- "remember:", because the kind column's CHECK listed four kinds. SQLite
-- cannot change a CHECK in place, so the table is rebuilt with the fifth kind
-- and the rows that carry the prefix move to it. Ids, keys and payloads are
-- kept, so planned work, attempts and due times survive.
ALTER TABLE sync_queue RENAME TO sync_queue_old;

CREATE TABLE sync_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK (kind IN ('window', 'history_run', 'edit', 'delete', 'remember')),
    chat_key TEXT NOT NULL CHECK (length(chat_key) = 64 AND chat_key NOT GLOB '*[^0-9a-f]*'),
    idempotency_key TEXT NOT NULL UNIQUE CHECK (length(idempotency_key) BETWEEN 1 AND 160),
    state TEXT NOT NULL CHECK (state IN ('queued', 'done', 'failed')),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    next_attempt_at INTEGER NOT NULL CHECK (next_attempt_at >= 0),
    payload TEXT NOT NULL CHECK (json_valid(payload) AND length(CAST(payload AS BLOB)) <= 1048576)
);

INSERT INTO sync_queue (id, kind, chat_key, idempotency_key, state, attempts, next_attempt_at, payload)
SELECT id,
    CASE WHEN kind = 'window' AND substr(idempotency_key, 1, 9) = 'remember:' THEN 'remember' ELSE kind END,
    chat_key, idempotency_key, state, attempts, next_attempt_at, payload
FROM sync_queue_old;

-- AUTOINCREMENT never reuses an id: carry the old table's high-water mark over.
DELETE FROM sqlite_sequence WHERE name = 'sync_queue';
INSERT INTO sqlite_sequence (name, seq) SELECT 'sync_queue', seq FROM sqlite_sequence WHERE name = 'sync_queue_old';

DROP TABLE sync_queue_old;
CREATE INDEX sync_queue_due ON sync_queue(state, next_attempt_at, id);
CREATE INDEX sync_queue_chat ON sync_queue(chat_key, state, id);
