-- v25: Keep the setup checklist in the sync service's database (C131)
-- One row per setup fact, content-free: the fact's id, its state and reason
-- code, when it entered them, when its counts last moved, the failed attempts
-- and the earliest next one (bounded backoff survives a restart), and its
-- counts as JSON. `step` is the device fact's installation successor: how many
-- times the account revoked this phone's installation id and a fresh one
-- was derived. The app's own facts (push registered, Space active, first
-- suggestion ready) are written by its reports; the rest by the reconciler.
CREATE TABLE sync_setup_fact (
    fact TEXT PRIMARY KEY CHECK (fact IN ('signed_in', 'device_registered', 'push_registered', 'chat_app_linked',
        'history_received', 'space_active', 'chats_registered', 'sync_running', 'first_suggestion_ready')),
    state TEXT NOT NULL CHECK (state IN ('done', 'working', 'needs_user', 'failing')),
    code TEXT CHECK (code IS NULL OR (length(code) BETWEEN 1 AND 64 AND code NOT GLOB '*[^a-z_]*')),
    since INTEGER NOT NULL CHECK (since >= 0),
    progressed_at INTEGER NOT NULL CHECK (progressed_at >= since),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    next_attempt_at INTEGER NOT NULL DEFAULT 0 CHECK (next_attempt_at >= 0),
    step INTEGER NOT NULL DEFAULT 0 CHECK (step >= 0),
    counts TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(counts) AND length(CAST(counts AS BLOB)) <= 4096),
    CHECK ((state = 'done') = (code IS NULL))
);
