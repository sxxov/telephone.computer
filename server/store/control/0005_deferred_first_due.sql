-- When each piece of deferred work first fell due, in Unix milliseconds: its due_at when it was scheduled, which a
-- claim leaves alone while it moves due_at on for a retry. The deferred-queue age (RFC §7.10) is how long ago the
-- oldest work still in the table first fell due, so work that keeps failing ages while it waits out its backoff.
ALTER TABLE deferred ADD COLUMN first_due_at INTEGER NOT NULL DEFAULT 0;
UPDATE deferred SET first_due_at = due_at;

-- The ticker's one query, once per deferred.Interval, reads the earliest of each from these indexes alone.
CREATE INDEX deferred_first_due ON deferred (first_due_at);
