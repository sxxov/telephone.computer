-- A flagged message whose Generate, for a Space, was refused, failed or answered no options while its chat was open:
-- it has none until the chat opens again, so the screen draws it as a plain message rather than options still
-- arriving, and the core asks for it no more in that open (C92). It holds ids alone, and follows the chat.
CREATE TABLE reply_none (
  chat_id INTEGER NOT NULL REFERENCES chat (id) ON DELETE CASCADE,
  -- The network's message id, as reply_flag names it.
  message_id TEXT NOT NULL,
  -- The Space's id, as reply_options names it.
  space_id TEXT NOT NULL,
  PRIMARY KEY (chat_id, message_id, space_id)
) STRICT;
