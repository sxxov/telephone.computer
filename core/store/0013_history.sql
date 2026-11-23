-- How each chat syncs its history, and what its network last said of it (RFC §5.3, §5.4, HI-5): the history ring's
-- numbers that core.sqlite cannot count itself. Every chat has its row, from its insert on: it syncs by default, has
-- nothing loading, and its network has not said it holds no more. The Matrix side (core/bridge) writes it as bridgev2
-- backfills the chat.
CREATE TABLE history (
  chat_id INTEGER PRIMARY KEY REFERENCES chat (id) ON DELETE CASCADE,
  -- Full: the user switched the chat to full sync, requests to the network for older history until its start.
  sync TEXT NOT NULL DEFAULT 'default' CHECK (sync IN ('default', 'full') /* enum core.v1.HistorySync */),
  -- The messages the network has handed over, older than the chat's oldest here, that are not here yet.
  pending INTEGER NOT NULL DEFAULT 0 CHECK (pending >= 0),
  -- The network has said it holds no older history than it has handed over: the total is exact.
  complete INTEGER NOT NULL DEFAULT 0
) STRICT;

INSERT INTO history (chat_id) SELECT id FROM chat;

CREATE TRIGGER chat_history AFTER INSERT ON chat BEGIN
  INSERT INTO history (chat_id) VALUES (NEW.id);
END;

-- The messages a chat holds, which the history ring's filled arm draws: each network message once, however many parts
-- it has, and each send the network has not accepted yet, which has no source id. The triggers below keep it as parts
-- are written, accepted and deleted, so the bar reads one column, not a count over the chat's rows.
ALTER TABLE chat ADD COLUMN messages INTEGER NOT NULL DEFAULT 0;

UPDATE chat SET messages = (
  SELECT count(DISTINCT m.source_id) + count(*) - count(m.source_id) FROM message AS m WHERE m.chat_id = chat.id);

-- A part starts a message unless another part of its network message is here already.
CREATE TRIGGER message_count_insert AFTER INSERT ON message
WHEN NEW.source_id IS NULL OR NOT EXISTS (
  SELECT 1 FROM message WHERE chat_id = NEW.chat_id AND source_id = NEW.source_id AND rowid <> NEW.rowid)
BEGIN
  UPDATE chat SET messages = messages + 1 WHERE id = NEW.chat_id;
END;

-- A part ends a message when it was the last part of its network message here.
CREATE TRIGGER message_count_delete AFTER DELETE ON message
WHEN OLD.source_id IS NULL OR NOT EXISTS (SELECT 1 FROM message WHERE chat_id = OLD.chat_id AND source_id = OLD.source_id)
BEGIN
  UPDATE chat SET messages = messages - 1 WHERE id = OLD.chat_id;
END;

-- A part whose source id changes, as a send the network accepts takes its id, leaves its old message and joins its new
-- one, by the two rules above.
CREATE TRIGGER message_count_update AFTER UPDATE OF source_id ON message
WHEN OLD.source_id IS NOT NEW.source_id
BEGIN
  UPDATE chat SET messages = messages - 1 WHERE id = OLD.chat_id AND (OLD.source_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM message WHERE chat_id = OLD.chat_id AND source_id = OLD.source_id));
  UPDATE chat SET messages = messages + 1 WHERE id = NEW.chat_id AND (NEW.source_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM message WHERE chat_id = NEW.chat_id AND source_id = NEW.source_id AND rowid <> NEW.rowid));
END;
