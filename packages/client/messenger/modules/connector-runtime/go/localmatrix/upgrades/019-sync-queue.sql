-- v19: Add the sync service's durable queue and per-chat sync state (M3)
-- Both tables hold descriptors only: chat keys, local sequence ranges, counts,
-- digests, and the job, run and lock ids the API returned. Message text never
-- enters them.

-- One unit of upload work: a live window, a history run, or an edit or delete
-- of one source message. The idempotency key de-duplicates planning, and a
-- row stays until its work is done or has failed for good.
CREATE TABLE sync_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK (kind IN ('window', 'history_run', 'edit', 'delete')),
    chat_key TEXT NOT NULL CHECK (length(chat_key) = 64 AND chat_key NOT GLOB '*[^0-9a-f]*'),
    idempotency_key TEXT NOT NULL UNIQUE CHECK (length(idempotency_key) BETWEEN 1 AND 160),
    state TEXT NOT NULL CHECK (state IN ('queued', 'done', 'failed')),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    next_attempt_at INTEGER NOT NULL CHECK (next_attempt_at >= 0),
    payload TEXT NOT NULL CHECK (json_valid(payload) AND length(CAST(payload AS BLOB)) <= 1048576)
);
CREATE INDEX sync_queue_due ON sync_queue(state, next_attempt_at, id);
CREATE INDEX sync_queue_chat ON sync_queue(chat_key, state, id);

-- What the sync service knows of one chat: how far its observations were
-- planned, whether the API knows the chat, the upload lock it holds (so a
-- restarted service renews instead of waiting for expiry), and when to ask
-- for the lock again after the API said no group funds the chat.
CREATE TABLE sync_chat (
    chat_key TEXT PRIMARY KEY CHECK (length(chat_key) = 64 AND chat_key NOT GLOB '*[^0-9a-f]*'),
    network TEXT NOT NULL CHECK (network IN ('whatsapp', 'instagram', 'facebook_messenger')),
    account_id TEXT NOT NULL CHECK (length(CAST(account_id AS BLOB)) BETWEEN 1 AND 256),
    portal_id TEXT NOT NULL CHECK (length(CAST(portal_id AS BLOB)) BETWEEN 1 AND 256),
    planned_through INTEGER NOT NULL DEFAULT 0 CHECK (planned_through >= 0),
    registered INTEGER NOT NULL DEFAULT 0 CHECK (registered IN (0, 1)),
    lock_generation INTEGER CHECK (lock_generation IS NULL OR lock_generation >= 1),
    lock_expires_at INTEGER CHECK ((lock_expires_at IS NULL) = (lock_generation IS NULL)),
    eligible_after INTEGER NOT NULL DEFAULT 0 CHECK (eligible_after >= 0),
    UNIQUE (network, account_id, portal_id)
);
