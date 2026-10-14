-- v20: Remember the source messages the owner's tenant already holds (M3b)
-- One row per message revision the API said the owner's tenant holds, so the
-- sync service leaves it out of the windows it streams: another device of
-- the owner uploaded it. Ids and revisions only; message text never enters.
CREATE TABLE sync_known_source (
    chat_key TEXT NOT NULL CHECK (length(chat_key) = 64 AND chat_key NOT GLOB '*[^0-9a-f]*'),
    message_id TEXT NOT NULL CHECK (length(message_id) BETWEEN 1 AND 256),
    revision TEXT NOT NULL CHECK (length(revision) BETWEEN 1 AND 256),
    PRIMARY KEY (chat_key, message_id, revision)
) WITHOUT ROWID;
