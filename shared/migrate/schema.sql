-- The migration runner's record of the files it applied. Every database it migrates holds this table, and Up creates it.
CREATE TABLE IF NOT EXISTS schema_migrations (
  -- The file's number: 1 for 0001_baseline.sql.
  version INTEGER PRIMARY KEY,
  -- The file's name.
  name TEXT NOT NULL,
  -- The file's content as shared/digest digests it, so a file changed after it was applied fails the boot.
  digest TEXT NOT NULL,
  -- When it was applied: RFC 3339, UTC.
  applied_at TEXT NOT NULL
) STRICT;
