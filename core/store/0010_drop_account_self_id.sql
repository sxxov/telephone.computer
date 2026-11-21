-- A chat's own sender ids come from its message rows.
ALTER TABLE account DROP COLUMN self_id;
