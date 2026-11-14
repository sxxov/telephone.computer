-- What a user's windows made (RFC §7.2, §7.3): the memories and the messages they cite, the processed set, the
-- messages deleted, and each window's receipt. server/chats owns these tables. None holds a message's raw content: a
-- memory's content is what the model wrote, and the rest are ids, counts and times.

-- A memory (C10): what the model wrote of a chat's messages, citing them. It never changes: a memory that supersedes
-- it, or a delete or edit of a message it cites, turns it inactive.
CREATE TABLE memories (
  -- A random UUID.
  id TEXT PRIMARY KEY,
  -- The chat, by its key (shared/chatkey).
  chat_key TEXT NOT NULL,
  -- The window that made it, by its window_key.
  window_key TEXT NOT NULL,
  content TEXT NOT NULL,
  -- Who stated its evidence and whom it is about, as stored sender refs (ingest.SenderRef); subject is empty when it is
  -- about no participant.
  speaker TEXT NOT NULL,
  subject TEXT NOT NULL,
  -- When its first cited message was sent, and just after its last was, in Unix milliseconds.
  source_start INTEGER NOT NULL,
  source_end INTEGER NOT NULL,
  -- The content's embedding, as little-endian float32s.
  vector BLOB NOT NULL,
  -- The extraction's model and prompt revision.
  model TEXT NOT NULL,
  prompt TEXT NOT NULL,
  -- When its window committed, in Unix milliseconds.
  created_at INTEGER NOT NULL,
  -- 1 until a memory supersedes it or a message it cites is deleted or edited.
  active INTEGER NOT NULL DEFAULT 1
) STRICT;

-- A chat's active memories, which a window's extraction is shown the nearest of.
CREATE INDEX memories_chat ON memories (chat_key, active);

-- A message a memory cites, at the revision it read.
CREATE TABLE citations (
  memory_id TEXT NOT NULL REFERENCES memories (id) ON DELETE CASCADE,
  message_id TEXT NOT NULL,
  revision TEXT NOT NULL,
  PRIMARY KEY (memory_id, message_id)
) STRICT, WITHOUT ROWID;

-- The memories citing a message, which its delete or edit invalidates.
CREATE INDEX citations_message ON citations (message_id);

-- A prior memory a memory replaces, which it turned inactive.
CREATE TABLE supersessions (
  memory_id TEXT NOT NULL REFERENCES memories (id) ON DELETE CASCADE,
  superseded_id TEXT NOT NULL REFERENCES memories (id) ON DELETE CASCADE,
  PRIMARY KEY (memory_id, superseded_id)
) STRICT, WITHOUT ROWID;

-- The processed set (RFC §7.3): each message, at each revision, that a window processed, whichever device uploaded it,
-- so that no message is processed or counted twice.
CREATE TABLE processed (
  chat_key TEXT NOT NULL,
  message_id TEXT NOT NULL,
  revision TEXT NOT NULL,
  -- 1 when its window failed for good: the model refused it or answered unusably twice, so it made no memory and is not
  -- tried again.
  failed INTEGER NOT NULL,
  PRIMARY KEY (chat_key, message_id, revision)
) STRICT, WITHOUT ROWID;

-- A message its owner deleted: a window that still carries it drops it (RFC §7.3).
CREATE TABLE deleted_sources (
  chat_key TEXT NOT NULL,
  message_id TEXT NOT NULL,
  -- When it was deleted, in Unix milliseconds.
  deleted_at INTEGER NOT NULL,
  PRIMARY KEY (chat_key, message_id)
) STRICT, WITHOUT ROWID;

-- A window's receipt: it was processed, with what it made and its control effects, content-free, which control.db's
-- committed_windows applies once (RFC §7.3). A later upload of the window is answered from it, and after a crash
-- between the two transactions its effects are applied from it without asking the model again.
CREATE TABLE receipts (
  window_key TEXT PRIMARY KEY,
  chat_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('live', 'history', 'edit') /* enum api.v1.WindowKind */),
  -- The Space that funds it (C48), whose usage counts its messages.
  space_id TEXT NOT NULL,
  -- How many of its messages it processed: those neither processed nor deleted before. Its usage.
  messages INTEGER NOT NULL,
  -- How many memories it made.
  memories INTEGER NOT NULL,
  -- When it committed, in Unix milliseconds: a receipt from before the server's boot is in the bucket once each file
  -- has had a whole pass since the boot (server/chats).
  committed_at INTEGER NOT NULL
) STRICT;

-- The incoming messages a window found to need a reply (SU-1), in window order: the replyable flags its control effects
-- set.
CREATE TABLE receipt_replyable (
  window_key TEXT NOT NULL REFERENCES receipts (window_key) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  message_id TEXT NOT NULL,
  PRIMARY KEY (window_key, position)
) STRICT, WITHOUT ROWID;
