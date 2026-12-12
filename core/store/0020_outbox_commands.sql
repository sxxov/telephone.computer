-- The outbox holds commands (RFC §5.4): each thing the user does in a chat that its network is to be told, kept until
-- the network answers it, so it survives a kill as a message does. A command is named by the id its network sends it
-- under, kept from the tap, so a re-dispatch of it reaches the network once. Erasing its chat or its message erases
-- it, event included, in the same transaction.
CREATE TABLE outbox_command (
  command_id TEXT NOT NULL PRIMARY KEY,
  chat_id INTEGER NOT NULL REFERENCES chat (id) ON DELETE CASCADE,
  -- The row the command sends, for a send; NULL for a command that has no row of its own.
  message_rowid INTEGER REFERENCES message (rowid) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('send') /* enum core.v1.CommandKind */),
  -- What the command needs that no row holds, such as a reaction's emoji or an edit's old text: never a copy of a
  -- row's content. A send needs nothing beyond its row.
  event TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(event)),
  -- Pending: to be handed over by this process, or handed over and not answered; waiting_network: held until its
  -- account connects. No other status is a command's, since an answer lets the command go.
  state TEXT NOT NULL CHECK (state IN ('pending', 'waiting_network', 'sent', 'delivered', 'read', 'failed_retryable', 'failed_permanent', 'unknown') /* enum core.v1.MessageStatus */),
  -- The hand-overs begun, each counted in a commit before it starts: a pending command with none was never handed
  -- over, so a process that died before its hand-over leaves it to go at the next wake, not unknown.
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0)
) STRICT;

-- A claim the last process left pending had its dispatch begun, as this file kept no count of hand-overs.
INSERT INTO outbox_command (command_id, chat_id, message_rowid, kind, state, attempts)
SELECT m.command_id, m.chat_id, m.rowid, 'send' /* enum core.v1.CommandKind */, m.status,
  CASE WHEN m.status = 'pending' /* enum core.v1.MessageStatus */ THEN 1 ELSE 0 END
FROM outbox AS o JOIN message AS m ON m.rowid = o.message_rowid
WHERE m.command_id IS NOT NULL;

-- A claim with no command id, which only a file written before sends kept their id holds, cannot be sent under a new
-- one without risking a second copy: it ends as the outbox ended it, unknown once its dispatch had begun, and failed
-- for good while it waited; its staged file goes at the bridge's next sweep.
UPDATE message SET
  status = CASE WHEN status = 'pending' /* enum core.v1.MessageStatus */ THEN 'unknown' /* enum core.v1.MessageStatus */
    ELSE 'failed_permanent' /* enum core.v1.MessageStatus */ END,
  failure = CASE WHEN status = 'pending' /* enum core.v1.MessageStatus */ THEN failure
    ELSE 'm.event_not_handled' /* event.MessageStatusGenericError */ END,
  media_json = CASE WHEN json_valid(media_json) THEN json_remove(media_json, '$.url') ELSE '' END
WHERE command_id IS NULL AND rowid IN (SELECT message_rowid FROM outbox);

DROP TABLE outbox;
ALTER TABLE outbox_command RENAME TO outbox;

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
