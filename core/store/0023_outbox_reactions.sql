-- The outbox gains the user's reactions (COMMAND_KIND_REACT and COMMAND_KIND_UNREACT): commands with no row of their
-- own, whose event names the part reacted to and the emoji. A chat hands its commands over in the order the user made
-- them, a reaction among the sends, and a command with no row has no row's place to be ordered by, so each command takes
-- a place of its own (seq), which a later rebuild carries over. The sends carried over here keep their rows' order. The
-- CHECK on kind lists every kind, so the table is rebuilt; its index and trigger carry over unchanged.
CREATE TABLE outbox_rebuilt (
  -- The command's place in the outbox: one written later has a greater one.
  seq INTEGER PRIMARY KEY,
  command_id TEXT NOT NULL UNIQUE,
  chat_id INTEGER NOT NULL REFERENCES chat (id) ON DELETE CASCADE,
  -- The row the command sends, for a send; NULL for a command that has no row of its own.
  message_rowid INTEGER REFERENCES message (rowid) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('send', 'read', 'react', 'unreact') /* enum core.v1.CommandKind */),
  -- What the command needs that no row holds, such as a reaction's emoji or an edit's old text, or the part a read
  -- reaches: never a copy of a row's content. A send needs nothing beyond its row.
  event TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(event)),
  -- Pending: to be handed over by this process, or handed over and not answered; waiting_network: held until its
  -- account connects. No other status is a command's, since an answer lets the command go.
  state TEXT NOT NULL CHECK (state IN ('pending', 'waiting_network', 'sent', 'delivered', 'read', 'failed_retryable', 'failed_permanent', 'unknown') /* enum core.v1.MessageStatus */),
  -- The hand-overs begun, each counted in a commit before it starts: a pending command with none was never handed
  -- over, so a process that died before its hand-over leaves it to go at the next wake, not unknown.
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0)
) STRICT;

INSERT INTO outbox_rebuilt (command_id, chat_id, message_rowid, kind, event, state, attempts)
SELECT command_id, chat_id, message_rowid, kind, event, state, attempts FROM outbox ORDER BY message_rowid;

DROP TABLE outbox;
ALTER TABLE outbox_rebuilt RENAME TO outbox;

CREATE INDEX outbox_message ON outbox (message_rowid);

-- A send's row shows its command's state while the outbox holds it, so the timeline reads one status and the outbox
-- moves one: the two never disagree. A row that has left the outbox's statuses keeps its own.
CREATE TRIGGER outbox_send_state AFTER UPDATE OF state ON outbox
WHEN NEW.kind = 'send' /* enum core.v1.CommandKind */
BEGIN
  UPDATE message SET status = NEW.state
  WHERE rowid = NEW.message_rowid
    AND status IN ('pending' /* enum core.v1.MessageStatus */, 'waiting_network' /* enum core.v1.MessageStatus */);
END;
