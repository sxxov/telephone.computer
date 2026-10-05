-- v15: Retain bounded WhatsApp history notification metadata (compatibility 15)
CREATE UNIQUE INDEX local_account_lineage_exact_epoch
    ON local_account_lineage(network, account_id, epoch);

CREATE TABLE local_whatsapp_history_notice (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    network TEXT NOT NULL CHECK (network = 'whatsapp'),
    owner_id TEXT NOT NULL CHECK (owner_id = '@owner:telephone.local'),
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
CREATE INDEX local_whatsapp_history_notice_order
    ON local_whatsapp_history_notice(network, account_id, id);

CREATE TABLE local_whatsapp_history_gap (
    network TEXT NOT NULL CHECK (network = 'whatsapp'),
    account_id TEXT NOT NULL,
    link_epoch TEXT NOT NULL,
    reason TEXT NOT NULL CHECK (reason IN
        ('inline_payload','invalid_metadata','metadata_over_limit','queue_full',
         'identity_conflict')),
    observed_count INTEGER NOT NULL CHECK (observed_count BETWEEN 1 AND 9223372036854775807),
    count_overflow INTEGER NOT NULL DEFAULT 0 CHECK (count_overflow IN (0,1)),
    first_observed_at TEXT NOT NULL,
    last_observed_at TEXT NOT NULL,
    PRIMARY KEY(network, account_id, link_epoch, reason),
    FOREIGN KEY(network, account_id, link_epoch)
        REFERENCES local_account_lineage(network, account_id, epoch) ON DELETE CASCADE
);
