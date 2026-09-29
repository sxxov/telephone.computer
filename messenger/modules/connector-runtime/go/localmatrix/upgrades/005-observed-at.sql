-- v5: Preserve first local observation time for future events
ALTER TABLE local_event ADD COLUMN observed_at TEXT;
