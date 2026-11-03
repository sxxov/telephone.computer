-- The read model (RFC §5.4): the accounts, chats, people and messages that screens show, and the message search
-- index. The Matrix side writes these rows from bridgev2's calls, and observed queries read them. Times are
-- milliseconds since the Unix epoch. Where a column holds a value of bridgev2's own vocabulary, it holds it as
-- upstream names it, with no CHECK that would copy upstream's list.

-- A login to a network: bridgev2's user login.
CREATE TABLE account (
  -- Ours, for a chat to name its account by.
  id INTEGER PRIMARY KEY,
  -- The network, as bridgev2's connector names itself.
  network TEXT NOT NULL,
  -- bridgev2's id for the login.
  login_id TEXT NOT NULL,
  -- The login's own user id on the network: the sender of this account's messages from any device.
  self_id TEXT NOT NULL DEFAULT '',
  -- The login's name, as the network shows it.
  name TEXT NOT NULL DEFAULT '',
  -- The login's last bridge state (bridgev2's status.BridgeStateEvent), or '' before the first.
  state TEXT NOT NULL DEFAULT '',
  -- When the network last sent anything for this login, or 0.
  last_data_at INTEGER NOT NULL DEFAULT 0,
  UNIQUE (network, login_id)
) STRICT;

-- A chat, as one account sees it: bridgev2's portal.
CREATE TABLE chat (
  -- Ours, for the chat's rows to name it by. Repeating key in every message and its indexes doubled the file.
  id INTEGER PRIMARY KEY,
  -- shared/chatkey.Of: the chat's name in the core API and to the server. Personal data, never logged.
  key TEXT NOT NULL UNIQUE,
  account_id INTEGER NOT NULL REFERENCES account (id) ON DELETE CASCADE,
  -- bridgev2's room type for the portal (database.RoomType): '' for a group, 'dm', 'group_dm' or 'space'.
  kind TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  -- The avatar's media reference, or ''.
  avatar TEXT NOT NULL DEFAULT '',
  -- The chat's place among the pinned chats, lowest first; NULL when it is not pinned.
  pinned_rank INTEGER,
  archived INTEGER NOT NULL DEFAULT 0,
  -- The chat is muted until then; 0 when it is not muted.
  muted_until INTEGER NOT NULL DEFAULT 0,
  -- How many messages the user has not read.
  unread INTEGER NOT NULL DEFAULT 0,
  -- The user marked the chat unread.
  marked_unread INTEGER NOT NULL DEFAULT 0,
  -- The seq of the chat's last message written; the next message takes the next number.
  last_seq INTEGER NOT NULL DEFAULT 0,
  -- The chat's last activity, which orders the inbox.
  sort_ts INTEGER NOT NULL DEFAULT 0,
  -- What the network allows in this chat: bridgev2's event.RoomFeatures, as JSON in upstream's own encoding. The UI
  -- shows edit, react, reply, media and formatting by it, never by network name.
  capabilities TEXT NOT NULL DEFAULT '{}'
) STRICT;

CREATE INDEX chat_account ON chat (account_id);

-- A person on a network: bridgev2's ghost. The one place a person's name is chosen.
CREATE TABLE person (
  network TEXT NOT NULL,
  -- The network's user id, as bridgev2's ghost id holds it.
  id TEXT NOT NULL,
  -- The phone number, in E.164, where the network has one.
  pn TEXT NOT NULL DEFAULT '',
  -- The network's other id for the person, where it has one (WhatsApp's LID).
  lid TEXT NOT NULL DEFAULT '',
  -- The name the user saved the person under.
  saved_name TEXT NOT NULL DEFAULT '',
  -- The name the person set for themselves.
  push_name TEXT NOT NULL DEFAULT '',
  -- The business's verified name.
  business_name TEXT NOT NULL DEFAULT '',
  -- The avatar's media reference, or ''.
  avatar TEXT NOT NULL DEFAULT '',
  -- What the app calls the person: the saved name, else the business name, else the person's own, else the number.
  display_name TEXT NOT NULL GENERATED ALWAYS AS (
    coalesce(nullif(saved_name, ''), nullif(business_name, ''), nullif(push_name, ''), pn)
  ) VIRTUAL,
  PRIMARY KEY (network, id)
) STRICT;

-- A message part, from the network or from a tap in this app. Its rowid is the row's key for its whole life.
CREATE TABLE message (
  -- AUTOINCREMENT, so a deleted row's key is never another row's.
  rowid INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id INTEGER NOT NULL REFERENCES chat (id) ON DELETE CASCADE,
  -- The network's message id; NULL for a send the network has not accepted yet.
  source_id TEXT,
  -- bridgev2's part id within the network's message: '' for its only part.
  part TEXT NOT NULL DEFAULT '',
  -- When the message was sent. The timeline is in sort_ts order, then seq.
  sort_ts INTEGER NOT NULL,
  -- The order the chat's rows were written in: chat.last_seq when this row was written.
  seq INTEGER NOT NULL,
  -- The sender's user id on the network.
  sender TEXT NOT NULL,
  -- The account's own login sent it, from this device or another.
  from_me INTEGER NOT NULL,
  -- The plain text: the body, or a media message's caption. message_fts indexes it.
  text TEXT NOT NULL DEFAULT '',
  -- The formatted body as sanitized markup, or '' when the text is plain.
  markup TEXT NOT NULL DEFAULT '',
  -- The source id of the message this one replies to, or ''.
  reply_to TEXT NOT NULL DEFAULT '',
  -- The attached media, as JSON, or '' for none.
  media_json TEXT NOT NULL DEFAULT '',
  -- Where the message stands between its sender and its recipient. For a message this account received, it is
  -- delivered, then read once the user has read it.
  status TEXT NOT NULL CHECK (status IN ('pending', 'waiting_network', 'sent', 'delivered', 'read', 'failed_retryable', 'failed_permanent', 'unknown') /* enum core.v1.MessageStatus */),
  -- Why a send failed, for a failed status; otherwise ''.
  failure TEXT NOT NULL DEFAULT '',
  -- When the message was last edited, or 0.
  edited_ts INTEGER NOT NULL DEFAULT 0,
  -- It was deleted for everyone: the row stays, without its text.
  deleted INTEGER NOT NULL DEFAULT 0,
  -- The outbox command sending it, for a send from this device; otherwise NULL.
  command_id TEXT UNIQUE
) STRICT;

CREATE UNIQUE INDEX message_source ON message (chat_id, source_id, part);
CREATE INDEX message_timeline ON message (chat_id, sort_ts, seq);

-- Each message takes its chat's next seq, which InsertMessage reads; this keeps the chat's count with it.
CREATE TRIGGER message_seq AFTER INSERT ON message BEGIN
  UPDATE chat SET last_seq = NEW.seq WHERE id = NEW.chat_id AND last_seq < NEW.seq;
END;

-- A reaction to a message: bridgev2's reaction, one per sender and emoji.
CREATE TABLE reaction (
  chat_id INTEGER NOT NULL REFERENCES chat (id) ON DELETE CASCADE,
  -- The source id of the message reacted to, which may arrive after its reactions.
  source_id TEXT NOT NULL,
  -- The reacting user's id on the network.
  sender TEXT NOT NULL,
  emoji TEXT NOT NULL,
  ts INTEGER NOT NULL,
  PRIMARY KEY (chat_id, source_id, sender, emoji)
) STRICT;

-- Message search (C60). It holds only the index, of each message's text as shared/searchtext.IndexText writes it, with
-- its Tokenizer; a match is read back from message by rowid. The triggers keep it with message, through
-- searchtext_index(), which every connection core/store opens provides.
CREATE VIRTUAL TABLE message_fts USING fts5 (
  text, content = '', contentless_delete = 1, tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER message_fts_insert AFTER INSERT ON message WHEN NEW.text <> '' BEGIN
  INSERT INTO message_fts (rowid, text) VALUES (NEW.rowid, searchtext_index(NEW.text));
END;

CREATE TRIGGER message_fts_update AFTER UPDATE OF text ON message BEGIN
  DELETE FROM message_fts WHERE rowid = OLD.rowid;
  INSERT INTO message_fts (rowid, text) SELECT NEW.rowid, searchtext_index(NEW.text) WHERE NEW.text <> '';
END;

CREATE TRIGGER message_fts_delete AFTER DELETE ON message BEGIN
  DELETE FROM message_fts WHERE rowid = OLD.rowid;
END;
