-- v21: Name source media by one local handle, and keep each attachment's kind (M3d)
-- With direct media the sources mint a local handle for every avatar and
-- attachment they name, and fetch no bytes while they sync. A replay of the
-- same source media finds the handle minted first by its media id, so a
-- message converted again saves the same row. local_event keeps what an
-- attachment is, so the app shows a photo or names the rest without reading
-- it. A room's avatar change is hinted to its chat, found by room id.
CREATE INDEX local_media_source ON local_media(media_id);
CREATE INDEX local_chat_room ON local_chat(room_id);
ALTER TABLE local_event ADD COLUMN media_kind TEXT NOT NULL DEFAULT ''
    CHECK (media_kind IN ('', 'image', 'sticker', 'video', 'audio', 'voice', 'file'));
