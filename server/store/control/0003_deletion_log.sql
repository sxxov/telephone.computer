-- Deleted accounts (RFC §7.7): a row per user, written in the transaction that deletes the account and never removed.
-- Every boot re-applies it before the server serves (store.Open), so a tenant file that a restore brings back for a
-- deleted user is erased again, its replica first: a deleted account stays deleted.
CREATE TABLE deletion_log (
  -- The user's id, which names their tenant file: tenants/<user_id>.db.
  user_id TEXT PRIMARY KEY,
  -- When the account was deleted, in Unix milliseconds.
  deleted_at INTEGER NOT NULL
) STRICT;
