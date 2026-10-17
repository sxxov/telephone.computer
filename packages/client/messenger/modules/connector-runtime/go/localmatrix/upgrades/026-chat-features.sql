-- v26: Keep what the message menu and chat settings show beyond messages (M14)
-- Read markers: how far each other person has read a chat, which the bridge
-- reports as that person's read receipt on a message. A marker only moves
-- forward. Delivery receipts: a direct chat's person has the message, as the
-- bridge reports them one message at a time. Stars: the messages the account
-- starred on its source, by the message's own id. All content-free: ids and
-- times in milliseconds. A receipt names its room without a foreign key, so a
-- receipt for a room the phone has not made yet is kept, not refused.
-- IF NOT EXISTS keeps a database whose version was wound back, by a test or a
-- failed upgrade, from stopping on a table it already has.
CREATE TABLE IF NOT EXISTS local_read_marker (
    room_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    read_up_to INTEGER NOT NULL CHECK (read_up_to >= 0),
    read_at INTEGER NOT NULL CHECK (read_at >= 0),
    PRIMARY KEY (room_id, user_id)
);

CREATE TABLE IF NOT EXISTS local_delivery (
    room_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    delivered_at INTEGER NOT NULL CHECK (delivered_at >= 0),
    PRIMARY KEY (room_id, event_id, user_id)
);

CREATE TABLE IF NOT EXISTS local_star (
    network TEXT NOT NULL,
    account_id TEXT NOT NULL,
    portal_id TEXT NOT NULL,
    receiver_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    starred_at INTEGER NOT NULL CHECK (starred_at >= 0),
    PRIMARY KEY (network, account_id, portal_id, receiver_id, message_id)
);
CREATE INDEX IF NOT EXISTS local_star_chat
    ON local_star(network, account_id, portal_id, receiver_id, starred_at);

-- The gallery counts and pages a chat's attachments by kind: only rows that
-- still have a handle (a removed message has none left) are indexed.
CREATE INDEX IF NOT EXISTS local_event_chat_attachment
    ON local_event(network, account_id, portal_id, receiver_id, media_kind, sequence)
    WHERE media_handle != '' AND revision_id IN ('', '0');
