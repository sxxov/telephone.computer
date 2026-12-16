-- What the phone holds of its suggested replies (SU-1, SU-4), so a screen draws them without waiting on the server:
-- which messages need a reply, and the options a Space has for them. Both are the server's answers, kept as they came.
-- Options can echo other members' memories, so they are server data the phone holds for its user, never synced: they
-- follow the chat they belong to, so a chat's delete, and its account's, takes them with it, and a sign-out keeps them
-- as it keeps the chats (SP-4, ID-7).

-- A message the server flagged as needing a reply, by an upload's answer or by SuggestionService.Get, whichever
-- member's window flagged it. The server never takes a flag back, so neither does the phone.
CREATE TABLE reply_flag (
  chat_id INTEGER NOT NULL REFERENCES chat (id) ON DELETE CASCADE,
  -- The network's message id, as a memory window names it.
  message_id TEXT NOT NULL,
  PRIMARY KEY (chat_id, message_id)
) STRICT;

-- The options one Space has for a flagged message, as Get answered them. A Space's options are its own (SU-6): the
-- same message holds a row for each Space that answered it.
CREATE TABLE reply_options (
  chat_id INTEGER NOT NULL REFERENCES chat (id) ON DELETE CASCADE,
  message_id TEXT NOT NULL,
  -- The Space's id, as the server's state names it.
  space_id TEXT NOT NULL,
  -- The server's api.v1.FlaggedMessage for it, encoded as it came.
  options BLOB NOT NULL,
  PRIMARY KEY (chat_id, message_id, space_id)
) STRICT;

-- An edit, a delete or the user's own reply makes a message's options stale: the server drops its own at the same
-- change. Triggers drop the phone's in the message write's own transaction, so no path that writes a message can
-- leave them. A rewrite the sender did not make (RewritePart) moves no edited_ts, and keeps them.
CREATE TRIGGER reply_options_edit AFTER UPDATE OF edited_ts, deleted ON message
WHEN NEW.source_id IS NOT NULL AND (NEW.edited_ts <> OLD.edited_ts OR NEW.deleted <> OLD.deleted)
BEGIN
  DELETE FROM reply_options WHERE chat_id = NEW.chat_id AND message_id = NEW.source_id;
END;

CREATE TRIGGER reply_options_delete AFTER DELETE ON message
WHEN OLD.source_id IS NOT NULL
BEGIN
  DELETE FROM reply_options WHERE chat_id = OLD.chat_id AND message_id = OLD.source_id;
END;

-- A reply of the user's, from this device or another, answers the message it quotes.
CREATE TRIGGER reply_options_reply AFTER INSERT ON message
WHEN NEW.from_me AND NEW.reply_to <> ''
BEGIN
  DELETE FROM reply_options WHERE chat_id = NEW.chat_id AND message_id = NEW.reply_to;
END;
