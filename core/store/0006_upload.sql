-- The memory windows (RFC §5.7, §7.3). The device is the durable queue: core/sync's planner cuts each chat it plans
-- into windows as its messages arrive, and upload keeps each window until the server's receipt. Times are milliseconds
-- since the Unix epoch.

-- A chat writes each row with its next seq, so the planner reads a chat's new rows by seq.
CREATE UNIQUE INDEX message_written ON message (chat_id, seq);

-- Where the planner stands in each chat it plans.
CREATE TABLE plan (
  chat_id INTEGER PRIMARY KEY REFERENCES chat (id) ON DELETE CASCADE,
  -- When planning the chat began: its messages sent since are live, and older ones history.
  live_from INTEGER NOT NULL,
  -- Every row of the chat with a seq at or below this is in a window, or is no message the server could cite.
  planned_seq INTEGER NOT NULL DEFAULT 0,
  -- Set when the server refused a window of the chat as in no active Space of the user's: the ETag of the state that
  -- listed it then. Its windows went with the refusal, and it plans nothing while the device holds that state; another
  -- that lists it, whose ETag differs, plans it from its first row. The ETag, not the version, since a paid period's
  -- end or renewal changes the answer with no new version. NULL while the server takes its windows.
  refused_etag TEXT
) STRICT;

-- A window that has no receipt yet. Its row goes once the server acknowledges it.
CREATE TABLE upload (
  id INTEGER PRIMARY KEY,
  -- shared/window.Key over the window's messages as they stood at its last upload, or when it was cut.
  window_key TEXT NOT NULL UNIQUE,
  chat_id INTEGER NOT NULL REFERENCES chat (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('live', 'history', 'edit') /* enum api.v1.WindowKind */),
  -- The window's message rows, by rowid, in window order: a JSON array.
  rowids TEXT NOT NULL,
  -- When its first message was sent: a chat's live windows upload oldest first, its history newest first.
  first_ts INTEGER NOT NULL,
  -- When it uploads next.
  next_at INTEGER NOT NULL,
  -- How many uploads of it in a row failed, which space out the next.
  failures INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE INDEX upload_due ON upload (next_at);

-- The server's state (FetchState, RFC §7.8) as the device last read it: one row, the answer as the server encoded it
-- and its ETag, which the next read sends. Which chats the planner plans is built from it alone (core/sync's Assigned).
CREATE TABLE server_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  etag TEXT NOT NULL,
  -- The GetStateResponse, in protobuf.
  state BLOB NOT NULL
) STRICT;
