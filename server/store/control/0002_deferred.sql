-- Work that must outlive a request (RFC §7.3): a store recheck, an invite email's retry, an account-erasure step, a
-- cancelled Space's deletion, a doorbell. server/deferred runs what is due once a minute. This is the server's only
-- job-like table.
CREATE TABLE deferred (
  -- One scheduling of the work. Scheduling a kind and key again replaces the row, and AUTOINCREMENT gives the new row
  -- a new id, so the ticker, which finishes work by id, never deletes work scheduled while it ran the old.
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  -- What to do: a name server/deferred has a handler for.
  kind TEXT NOT NULL,
  -- What to do it to, such as a user or a Space id.
  key TEXT NOT NULL,
  -- When it is due, in Unix milliseconds.
  due_at INTEGER NOT NULL,
  -- How many times its handler has failed, which spaces its retries.
  attempts INTEGER NOT NULL DEFAULT 0,
  -- What the handler needs beyond the key. Never raw content (C21).
  payload BLOB NOT NULL,
  UNIQUE (kind, key)
) STRICT;

-- The ticker's one query reads only due rows.
CREATE INDEX deferred_due ON deferred (due_at);
