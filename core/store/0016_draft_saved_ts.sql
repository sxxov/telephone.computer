-- When the draft was last written, in milliseconds since the epoch: the time a chat's row shows for its draft and the
-- place the chat takes among the unpinned, as WhatsApp's does. A draft kept before this column holds 0, which counts as
-- no draft time.
ALTER TABLE draft ADD COLUMN saved_ts INTEGER NOT NULL DEFAULT 0;
