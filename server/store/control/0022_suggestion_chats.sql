-- A row's options are written from the asker's copy of the target's chat, the target and the messages it is read with,
-- so that chat is a dependency of every row in every respect (proposal 0049): its epoch is recorded and checked, the
-- grant is decided over it, and its invalidation, revocation and owner's erasure delete the row. A row's chats are one
-- table, each chat with the epoch its generation read: the asker's, and each chat a memory shown came from. Each memory
-- is keyed under its chat, so every query by chat reads one table and covers the asker's chat by construction. The
-- tables of 0019 are recreated empty; no handler ever wrote a row.
DROP TABLE suggestion_option_memories;
DROP TABLE suggestion_options;
DROP TABLE suggestion_dependencies;
DROP TABLE suggestion_cache;

-- A Space's options for a target, the message message_id of the canonical chat canonical_id, from a model and prompt
-- revision, with the target rev its generation read, and that generation, by when it began in Unix milliseconds: a
-- write keeps the newer generation's row.
CREATE TABLE suggestion_cache (
  id INTEGER PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES spaces (id) ON DELETE CASCADE,
  canonical_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  model TEXT NOT NULL,
  prompt TEXT NOT NULL,
  target_rev INTEGER NOT NULL,
  generation INTEGER NOT NULL,
  -- When it was written, in Unix milliseconds: a restore empties what was written before it began.
  written_at INTEGER NOT NULL,
  UNIQUE (space_id, canonical_id, message_id, model, prompt)
) STRICT;

CREATE INDEX suggestion_cache_written ON suggestion_cache (written_at);

-- A chat a row depends on, with its epoch that the generation read: the asker's copy of the target's chat, and each
-- chat a memory the generation was shown came from.
CREATE TABLE suggestion_chats (
  cache_id INTEGER NOT NULL REFERENCES suggestion_cache (id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL,
  chat_key TEXT NOT NULL,
  chat_epoch INTEGER NOT NULL,
  PRIMARY KEY (cache_id, owner_id, chat_key)
) STRICT, WITHOUT ROWID;

-- The rows depending on a chat, which its invalidation, its revocation and its owner's erasure delete.
CREATE INDEX suggestion_chats_chat ON suggestion_chats (owner_id, chat_key);

-- A memory the generation was shown, cited or not, under its chat's entry.
CREATE TABLE suggestion_dependencies (
  cache_id INTEGER NOT NULL,
  owner_id TEXT NOT NULL,
  chat_key TEXT NOT NULL,
  memory_id TEXT NOT NULL,
  PRIMARY KEY (cache_id, owner_id, chat_key, memory_id),
  FOREIGN KEY (cache_id, owner_id, chat_key)
    REFERENCES suggestion_chats (cache_id, owner_id, chat_key) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;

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
