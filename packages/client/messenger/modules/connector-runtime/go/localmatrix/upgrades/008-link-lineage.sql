-- v8: Retain first-pair observation lineage without certifying session liveness
CREATE TABLE local_account_lineage (
    network TEXT NOT NULL CHECK (network = 'whatsapp'),
    account_id TEXT NOT NULL CHECK (length(CAST(account_id AS BLOB)) BETWEEN 1 AND 256 AND instr(account_id, char(0)) = 0),
    bridge_id TEXT NOT NULL CHECK (length(CAST(bridge_id AS BLOB)) BETWEEN 1 AND 256 AND instr(bridge_id, char(0)) = 0),
    owner_id TEXT NOT NULL CHECK (length(CAST(owner_id AS BLOB)) BETWEEN 1 AND 256 AND instr(owner_id, char(0)) = 0),
    connection_id TEXT NOT NULL CHECK (length(connection_id) = 48 AND connection_id NOT GLOB '*[^0-9a-f]*'),
    attempt_id TEXT NOT NULL CHECK (length(CAST(attempt_id AS BLOB)) BETWEEN 1 AND 256 AND instr(attempt_id, char(0)) = 0),
    epoch TEXT NOT NULL UNIQUE CHECK (length(epoch) = 48 AND epoch NOT GLOB '*[^0-9a-f]*'),
    recorded_at TEXT NOT NULL,
    PRIMARY KEY (network, account_id),
    UNIQUE (network, attempt_id)
);
ALTER TABLE local_event ADD COLUMN link_epoch TEXT;
ALTER TABLE local_message_removal ADD COLUMN link_epoch TEXT;
