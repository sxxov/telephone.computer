-- An account's erasure becomes a kind of deferred work (server.v1.DeferredKind's erasure), so deferred is rebuilt with
-- the CHECK copied from server/gen/server/v1/enums.sql, as 0010 rebuilt it: a new table, the rows copied with their ids,
-- the old dropped, the new renamed. 0011's trigger names deferred, so it is dropped before deferred is and created
-- again after the rename, as 0011 says.

-- Work that must outlive a request (RFC §7.3), which server/deferred runs once it is due. This is the server's only
-- job-like table.
CREATE TABLE deferred_new (
  -- One scheduling of the work. Scheduling a kind and key again replaces the row, and AUTOINCREMENT gives the new row
  -- a new id, so the ticker, which finishes work by id, never deletes work scheduled while it ran the old.
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  -- What to do, by its stored name: server/deferred has a handler for each kind.
  kind TEXT NOT NULL CHECK (kind IN ('doorbell', 'store_recheck', 'erasure') /* enum server.v1.DeferredKind */),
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

DROP TRIGGER store_subscription_recheck;

DROP TABLE deferred;

ALTER TABLE deferred_new RENAME TO deferred;

CREATE TRIGGER store_subscription_recheck AFTER DELETE ON store_subscriptions BEGIN
  DELETE FROM deferred WHERE kind = 'store_recheck' /* enum server.v1.DeferredKind */ AND key = OLD.recheck_key;
END;

-- The ticker's summary reads the earliest of each from these indexes alone, and its due read only due rows.
CREATE INDEX deferred_due ON deferred (due_at);
CREATE INDEX deferred_first_due ON deferred (first_due_at);
