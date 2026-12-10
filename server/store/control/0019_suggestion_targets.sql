-- A target is a message of a canonical chat, the conversation every member's copy shares (chatkey.CanonicalID), so one
-- group message has one row, one rev and one flag for every member of a Space (C104): a chat key differs on each
-- member's account. The tables of 0015 are recreated empty, keyed so; no handler ever wrote a row. chat_epochs keep
-- (owner_id, chat_key), since a memory lives in its owner's file.
DROP TABLE suggestion_options;
DROP TABLE suggestion_dependencies;
DROP TABLE suggestion_cache;
DROP TABLE target_revs;

-- A target's rev, which moves with a real reply to it, or an edit or delete of it. One with no row is at rev 0.
CREATE TABLE target_revs (
  canonical_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  rev INTEGER NOT NULL,
  PRIMARY KEY (canonical_id, message_id)
) STRICT, WITHOUT ROWID;

-- A Space's options for a target, the message message_id of the canonical chat canonical_id, from a model and prompt
-- revision, with the access epoch and target rev its generation read, and that generation, by when it began in Unix
-- milliseconds: a write keeps the newer generation's row.
CREATE TABLE suggestion_cache (
  id INTEGER PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES spaces (id) ON DELETE CASCADE,
  canonical_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  model TEXT NOT NULL,
  prompt TEXT NOT NULL,
  access_epoch INTEGER NOT NULL,
  target_rev INTEGER NOT NULL,
  generation INTEGER NOT NULL,
  -- When it was written, in Unix milliseconds: a restore empties what was written before it began.
  written_at INTEGER NOT NULL,
  UNIQUE (space_id, canonical_id, message_id, model, prompt)
) STRICT;

CREATE INDEX suggestion_cache_written ON suggestion_cache (written_at);

-- A memory a row's options came from, with the epoch of its chat that the generation read.
CREATE TABLE suggestion_dependencies (
  cache_id INTEGER NOT NULL REFERENCES suggestion_cache (id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL,
  chat_key TEXT NOT NULL,
  memory_id TEXT NOT NULL,
  chat_epoch INTEGER NOT NULL,
  PRIMARY KEY (cache_id, owner_id, chat_key, memory_id)
) STRICT, WITHOUT ROWID;

-- The rows depending on a chat, which its cleanup deletes.
CREATE INDEX suggestion_dependencies_chat ON suggestion_dependencies (owner_id, chat_key);

-- A row's options, in order: what the model wrote.
CREATE TABLE suggestion_options (
  cache_id INTEGER NOT NULL REFERENCES suggestion_cache (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (cache_id, position)
) STRICT, WITHOUT ROWID;

-- The memories an option cites, which the Sources sheet reads under the grants of any memory: their number is the
-- app's "From n memories". Each is one of its row's dependencies, so a move of its chat's epoch makes the row stale.
CREATE TABLE suggestion_option_memories (
  cache_id INTEGER NOT NULL,
  position INTEGER NOT NULL,
  owner_id TEXT NOT NULL,
  chat_key TEXT NOT NULL,
  memory_id TEXT NOT NULL,
  PRIMARY KEY (cache_id, position, owner_id, chat_key, memory_id),
  FOREIGN KEY (cache_id, position) REFERENCES suggestion_options (cache_id, position) ON DELETE CASCADE,
  FOREIGN KEY (cache_id, owner_id, chat_key, memory_id)
    REFERENCES suggestion_dependencies (cache_id, owner_id, chat_key, memory_id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;

-- A message of a canonical chat that a member's window classified as needing a reply (RFC §7.5). A flag never clears
-- (C24), and the first member's stands: members' classifications union.
CREATE TABLE replyable (
  canonical_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  PRIMARY KEY (canonical_id, message_id)
) STRICT, WITHOUT ROWID;
