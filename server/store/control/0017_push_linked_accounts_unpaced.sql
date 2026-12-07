-- A linked account's doorbell is no longer paced: its pushes fold only into a doorbell not yet claimed, and the next
-- rings at once, so the column that held when the last was due goes. The server's own changes keep theirs, on
-- push_registrations.
ALTER TABLE push_linked_accounts DROP COLUMN rung_at;
