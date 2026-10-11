-- v7: Record observed account-local whole-message removals
CREATE TABLE local_observation_cursor (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    last_sequence INTEGER NOT NULL CHECK (last_sequence >= 0)
);
INSERT INTO local_observation_cursor
    VALUES (1, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'local_event'), 0));
CREATE TABLE local_message_removal (
    sequence INTEGER PRIMARY KEY,
    event_id TEXT NOT NULL UNIQUE,
    network TEXT NOT NULL,
    account_id TEXT NOT NULL,
    portal_id TEXT NOT NULL,
    receiver_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    observed_at TEXT NOT NULL,
    UNIQUE (network, account_id, portal_id, receiver_id, message_id)
);
CREATE INDEX local_message_removal_account_sequence
    ON local_message_removal(network, account_id, sequence);
