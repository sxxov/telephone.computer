-- v22: Keep an attachment's file name, size and playing time (M8)
-- The source describes each attachment it names; the read model carries the
-- name, size and duration so the app can label a file, a video or a voice
-- note without reading it. Zero and the empty name mean the source gave none.
ALTER TABLE local_event ADD COLUMN media_name TEXT NOT NULL DEFAULT '';
ALTER TABLE local_event ADD COLUMN media_size INTEGER NOT NULL DEFAULT 0 CHECK (media_size >= 0);
ALTER TABLE local_event ADD COLUMN media_duration_ms INTEGER NOT NULL DEFAULT 0 CHECK (media_duration_ms >= 0);
