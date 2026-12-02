-- deferred's kind becomes the stored enum server.v1.DeferredKind, its CHECK copied from server/gen/server/v1/enums.sql
-- (RFC §8.2). SQLite cannot alter a CHECK, so the table is rebuilt in SQLite's order (a new table, the rows copied, the
-- old dropped, the new renamed), and each later kind brings a migration that rebuilds it again. Every row moves as it
-- stands, with its id, so work already scheduled still runs. A row of a kind the enum does not name fails the CHECK,
-- and with it the migration, so a binary that could not run it never boots over it.

-- Work that must outlive a request (RFC §7.3), which server/deferred runs once it is due. This is the server's only
-- job-like table.
CREATE TABLE deferred_new (
  -- One scheduling of the work. Scheduling a kind and key again replaces the row, and AUTOINCREMENT gives the new row
  -- a new id, so the ticker, which finishes work by id, never deletes work scheduled while it ran the old.
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  -- What to do, by its stored name: server/deferred has a handler for each kind.
  kind TEXT NOT NULL CHECK (kind IN ('doorbell', 'store_recheck') /* enum server.v1.DeferredKind */),
  -- What to do it to, such as a device and a login.
  key TEXT NOT NULL,
  -- When it is due, in Unix milliseconds.
  due_at INTEGER NOT NULL,
  -- When it first fell due, in Unix milliseconds: its due_at when it was scheduled, which a claim leaves alone while it
  -- moves due_at on for a retry. The deferred-queue age (RFC §7.10) is how long ago the oldest work first fell due, so
  -- work that keeps failing ages while it waits out its backoff.
  first_due_at INTEGER NOT NULL,
  -- How many times its handler has failed, which spaces its retries.
  attempts INTEGER NOT NULL DEFAULT 0,
  -- The kind's payload: the server.v1 message named as the kind is, in deterministic protobuf binary. Never raw
  -- content (C21): tools/cmd/sensitivity refuses CONTENT and SECRET fields in server.v1.
  payload BLOB NOT NULL,
  UNIQUE (kind, key)
) STRICT;

INSERT INTO deferred_new (id, kind, key, due_at, first_due_at, attempts, payload)
SELECT id, kind, key, due_at, first_due_at, attempts, payload FROM deferred;

DROP TABLE deferred;

ALTER TABLE deferred_new RENAME TO deferred;

-- The ticker's summary reads the earliest of each from these indexes alone, and its due read only due rows.
CREATE INDEX deferred_due ON deferred (due_at);
CREATE INDEX deferred_first_due ON deferred (first_due_at);
