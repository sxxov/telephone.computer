-- A deletion's erasure is finished once every erasure step has run (RFC §7.7): its memberships, owned Spaces and their
-- cache rows, the tenant's chat epochs, then the tenant file. Every boot re-queues each erasure not finished, so a step
-- that a restart or a restore interrupted runs again. Deletions logged before this mark count as unfinished.

-- When the account's erasure finished, in Unix milliseconds; 0 while a step is left.
ALTER TABLE deletion_log ADD COLUMN finished_at INTEGER NOT NULL DEFAULT 0;
