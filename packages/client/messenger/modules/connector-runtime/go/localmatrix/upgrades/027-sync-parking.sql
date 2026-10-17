-- v27: Park a chat's history without parking the chat, and order history by recency (BP-04)
-- A chat parked because a Space has no messages left now says so (parked_for), so the status tells it from a chat no
-- paid group funds. history_after is when a chat's history items ask the API again after it answered that history is
-- paused (eligible_after parks the whole chat, live windows included; this parks the history alone). activity is the
-- chat's newest ordinary message as of its last plan, in the chat list's own key (fixed width, so text order is time
-- order), which the history lane takes the newest chats first by.
ALTER TABLE sync_chat ADD COLUMN parked_for TEXT NOT NULL DEFAULT ''
    CHECK (parked_for IN ('', 'quota_exhausted'));
ALTER TABLE sync_chat ADD COLUMN history_after INTEGER NOT NULL DEFAULT 0 CHECK (history_after >= 0);
ALTER TABLE sync_chat ADD COLUMN activity TEXT NOT NULL DEFAULT '';
