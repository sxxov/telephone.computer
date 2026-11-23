-- How each chat syncs its history, and what its network last said of it (RFC §5.3, §5.4, HI-5): the history ring's
-- numbers that core.sqlite cannot count itself. A chat with no row syncs by default and has nothing loading, and its
-- network has not said it holds no more. The Matrix side (core/bridge) writes it as bridgev2 backfills the chat.
CREATE TABLE history (
  chat_id INTEGER PRIMARY KEY REFERENCES chat (id) ON DELETE CASCADE,
  -- The user switched the chat to full sync: requests to the network for older history until its start.
  full_sync INTEGER NOT NULL DEFAULT 0,
  -- The messages the network has handed over, older than the chat's oldest here, that are not here yet.
  pending INTEGER NOT NULL DEFAULT 0 CHECK (pending >= 0),
  -- The network has said it holds no older history than it has handed over: the total is exact.
  complete INTEGER NOT NULL DEFAULT 0
) STRICT;
