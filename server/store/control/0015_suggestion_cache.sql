-- The suggestion cache (RFC §7.6): a Space's reply options for a target message, group-common (C42, C104), with the
-- epochs that say whether they still stand. A row is valid only while the Space's access_epoch, the target's rev and
-- the chat epoch of every chat it depends on are what it recorded; a stale row is a miss, and the rows are deleted only
-- as a cleanup. A generation writes its row only if the epochs it read at search time still hold, in the same control
-- transaction, so it never writes a row an invalidation made stale meanwhile. A restore empties the cache: its rows may
-- cite memories newer than their tenant file's copy (RFC §7.2).

-- Moves with every assignment, membership or entitlement change of the Space.
ALTER TABLE spaces ADD COLUMN access_epoch INTEGER NOT NULL DEFAULT 0;

-- A chat's epoch, which moves before a memory of it is invalidated or superseded, or a source of it is deleted or
-- edited, and for every chat of an account that is deleted. A chat with no row is at epoch 0. The rows outlive their
-- owner's account, so no epoch ever moves back.
CREATE TABLE chat_epochs (
  owner_id TEXT NOT NULL,
  chat_key TEXT NOT NULL,
  epoch INTEGER NOT NULL,
  PRIMARY KEY (owner_id, chat_key)
) STRICT, WITHOUT ROWID;

-- A target message's rev, which moves with a real reply to it, or an edit or delete of it. One with no row is at rev 0.
CREATE TABLE target_revs (
  owner_id TEXT NOT NULL,
  chat_key TEXT NOT NULL,
  message_id TEXT NOT NULL,
  rev INTEGER NOT NULL,
  PRIMARY KEY (owner_id, chat_key, message_id)
) STRICT, WITHOUT ROWID;

-- A Space's options for a target, the message message_id of owner_id's chat chat_key, from a model and prompt revision,
-- with the access epoch and target rev its generation read, and that generation, by when it began in Unix milliseconds:
-- a write keeps the newer generation's row.
CREATE TABLE suggestion_cache (
  id INTEGER PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES spaces (id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL,
  chat_key TEXT NOT NULL,
  message_id TEXT NOT NULL,
  model TEXT NOT NULL,
  prompt TEXT NOT NULL,
  access_epoch INTEGER NOT NULL,
  target_rev INTEGER NOT NULL,
  generation INTEGER NOT NULL,
  -- When it was written, in Unix milliseconds: a restore empties what was written before it began.
  written_at INTEGER NOT NULL,
  UNIQUE (space_id, owner_id, chat_key, message_id, model, prompt)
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

-- A row's options, in order: what the model wrote, and how many memories each came from.
CREATE TABLE suggestion_options (
  cache_id INTEGER NOT NULL REFERENCES suggestion_cache (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  text TEXT NOT NULL,
  memories INTEGER NOT NULL,
  PRIMARY KEY (cache_id, position)
) STRICT, WITHOUT ROWID;
