-- v9: Close retained observation membership without authorizing uploads
CREATE TABLE local_upload_window (
    window_id INTEGER PRIMARY KEY AUTOINCREMENT,
    connection_id TEXT NOT NULL CHECK (length(connection_id) = 48 AND connection_id NOT GLOB '*[^0-9a-f]*'),
    network TEXT NOT NULL CHECK (network IN ('whatsapp', 'instagram', 'facebook_messenger')),
    account_id TEXT NOT NULL CHECK (length(CAST(account_id AS BLOB)) BETWEEN 1 AND 256 AND instr(account_id, char(0)) = 0),
    link_epoch TEXT CHECK (link_epoch IS NULL OR (length(link_epoch) = 48 AND link_epoch NOT GLOB '*[^0-9a-f]*')),
    after_sequence INTEGER NOT NULL CHECK (typeof(after_sequence) = 'integer' AND after_sequence >= 0),
    through_sequence INTEGER NOT NULL CHECK (typeof(through_sequence) = 'integer' AND through_sequence > after_sequence),
    member_count INTEGER NOT NULL CHECK (typeof(member_count) = 'integer' AND member_count BETWEEN 1 AND 100),
    identity_digest TEXT NOT NULL CHECK (length(identity_digest) = 64 AND identity_digest NOT GLOB '*[^0-9a-f]*'),
    closed_at TEXT NOT NULL CHECK (length(CAST(closed_at AS BLOB)) BETWEEN 1 AND 64 AND instr(closed_at, char(0)) = 0),
    UNIQUE (connection_id, network, account_id, after_sequence)
);
CREATE INDEX local_upload_window_account_id
    ON local_upload_window(connection_id, network, account_id, window_id);
