-- What may notify: a message the account received live, or a reaction to one of the account's own messages, written in
-- the transaction that stores it. History never writes one, so the notify pass needs no cursor over message and no
-- filter for history, one's own messages or reads elsewhere. A row holds no content: it points at the stored message,
-- and for a reaction at the reaction and the message reacted to, whose place in the timeline a read clears it by.
-- claimed_at is when a notify pass took the row: the pass posts, then deletes what it claimed, and a claim a killed
-- pass left is taken again once it is old.
CREATE TABLE notify_due (
  id INTEGER PRIMARY KEY,
  chat_id INTEGER NOT NULL REFERENCES chat (id) ON DELETE CASCADE,
  message_rowid INTEGER NOT NULL REFERENCES message (rowid) ON DELETE CASCADE,
  reaction_rowid INTEGER UNIQUE,
  claimed_at INTEGER
) STRICT;

CREATE INDEX notify_due_chat ON notify_due (chat_id);

CREATE INDEX notify_due_message ON notify_due (message_rowid);

-- A reaction taken back, or gone with its message or chat, no longer notifies. reaction is keyed by its chat, message,
-- sender and emoji id, so no foreign key can name its implicit rowid, and its delete takes the row. That rowid holds
-- only while nothing rebuilds reaction: a VACUUM or a table rebuild may renumber it.
CREATE TRIGGER notify_due_reaction_delete AFTER DELETE ON reaction BEGIN
  DELETE FROM notify_due WHERE reaction_rowid = OLD.rowid;
END;

-- Whether this device's notifications show what a message says, or only who sent it.
CREATE TABLE notify_setting (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  previews INTEGER NOT NULL
) STRICT;

INSERT INTO notify_setting (id, previews) VALUES (1, 1);
