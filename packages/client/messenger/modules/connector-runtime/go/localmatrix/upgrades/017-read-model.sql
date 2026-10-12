-- v17: Add the native read model and rename local identifiers to telephone.computer (C113)
-- upgrade_read_model.go runs this file, then renames identifiers and fills local_chat.

-- One row per chat with a local event: the chat key, so readers resolve and
-- page chats without hashing. Its unique key also serves `WHERE network=?`.
CREATE TABLE local_chat (
    chat_key TEXT PRIMARY KEY CHECK (length(chat_key) = 64 AND chat_key NOT GLOB '*[^0-9a-f]*'),
    network TEXT NOT NULL CHECK (network IN ('whatsapp', 'instagram', 'facebook_messenger')),
    account_id TEXT NOT NULL,
    portal_id TEXT NOT NULL,
    receiver_id TEXT NOT NULL CHECK (receiver_id = account_id),
    room_id TEXT NOT NULL,
    UNIQUE (network, account_id, portal_id, receiver_id)
);

-- The owner check names the renamed local Matrix owner.
CREATE TABLE local_whatsapp_history_notice_017 (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    network TEXT NOT NULL CHECK (network = 'whatsapp'),
    owner_id TEXT NOT NULL CHECK (owner_id = '@owner:telephone.computer.local'),
    account_id TEXT NOT NULL CHECK (length(CAST(account_id AS BLOB)) BETWEEN 1 AND 256),
    link_epoch TEXT NOT NULL CHECK (length(link_epoch) = 48 AND link_epoch NOT GLOB '*[^0-9a-f]*'),
    capture_generation INTEGER NOT NULL CHECK (capture_generation > 0),
    source_notification_id TEXT NOT NULL CHECK (length(CAST(source_notification_id AS BLOB)) BETWEEN 1 AND 256),
    direct_path TEXT NOT NULL CHECK (length(CAST(direct_path AS BLOB)) BETWEEN 1 AND 2048),
    media_key BLOB NOT NULL CHECK (length(media_key) = 32),
    file_sha256 BLOB NOT NULL CHECK (length(file_sha256) = 32),
    file_enc_sha256 BLOB NOT NULL CHECK (length(file_enc_sha256) = 32),
    enc_handle TEXT CHECK (enc_handle IS NULL OR length(CAST(enc_handle AS BLOB)) <= 512),
    file_length INTEGER CHECK (file_length IS NULL OR file_length BETWEEN 1 AND 8388608),
    sync_type INTEGER NOT NULL CHECK (sync_type BETWEEN 0 AND 6),
    chunk_order INTEGER CHECK (chunk_order IS NULL OR chunk_order BETWEEN 0 AND 4294967295),
    progress INTEGER CHECK (progress IS NULL OR progress BETWEEN 0 AND 4294967295),
    oldest_message_seconds INTEGER,
    original_message_id TEXT CHECK (original_message_id IS NULL OR length(CAST(original_message_id AS BLOB)) BETWEEN 0 AND 256),
    metadata_bytes INTEGER NOT NULL CHECK (metadata_bytes BETWEEN 1 AND 65536),
    projection_sha256 BLOB NOT NULL CHECK (length(projection_sha256) = 32),
    observed_at TEXT NOT NULL CHECK (length(observed_at) = 30 AND observed_at GLOB '????-??-??T??:??:??.?????????Z'),
    state TEXT NOT NULL DEFAULT 'pending' CHECK (state = 'pending'),
    UNIQUE(network, account_id, link_epoch, source_notification_id),
    FOREIGN KEY(network, account_id, link_epoch)
        REFERENCES local_account_lineage(network, account_id, epoch) ON DELETE CASCADE
);
INSERT INTO local_whatsapp_history_notice_017
    SELECT id, network, '@owner:telephone.computer.local', account_id, link_epoch, capture_generation,
        source_notification_id, direct_path, media_key, file_sha256, file_enc_sha256, enc_handle, file_length,
        sync_type, chunk_order, progress, oldest_message_seconds, original_message_id, metadata_bytes,
        projection_sha256, observed_at, state
    FROM local_whatsapp_history_notice;
DROP TABLE local_whatsapp_history_notice;
ALTER TABLE local_whatsapp_history_notice_017 RENAME TO local_whatsapp_history_notice;
CREATE INDEX local_whatsapp_history_notice_order
    ON local_whatsapp_history_notice(network, account_id, id);
