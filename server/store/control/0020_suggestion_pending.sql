-- How many invalidations of a chat's memories, or of a target, are in flight: begun in the control transaction before
-- their tenant transaction and not yet finished after it (RFC §7.6). control.db and a tenant file share no transaction,
-- so a search can read a bumped epoch beside the old memory; a cache write is refused while the count is not zero.
-- Only the change's own Begin and Finish move it, and every boot clears what an interrupted one left. It never goes
-- below zero, since a negative count would let the next writer's mark read as none.
ALTER TABLE chat_epochs ADD COLUMN pending INTEGER NOT NULL DEFAULT 0 CHECK (pending >= 0);

ALTER TABLE target_revs ADD COLUMN pending INTEGER NOT NULL DEFAULT 0 CHECK (pending >= 0);
