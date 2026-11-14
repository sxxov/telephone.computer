-- What a window's control transaction writes (RFC §7.3): the messages each Space funded, and which windows' effects are
-- applied, so a window's receipt is applied once. server/chats owns these tables. Neither holds content.

-- The messages a Space funded in a period (BI-4): those its windows processed, counted with the work, so a restart that
-- forgets admission's reservations loses no count.
CREATE TABLE space_usage (
  space_id TEXT NOT NULL REFERENCES spaces (id) ON DELETE CASCADE,
  -- When the period began, in Unix milliseconds: a UTC month's first instant, until store periods arrive with billing.
  period INTEGER NOT NULL,
  messages INTEGER NOT NULL,
  PRIMARY KEY (space_id, period)
) STRICT, WITHOUT ROWID;

-- A window whose receipt's effects are applied, keyed by its user and window_key: never by the key alone, since a chat's
-- other party knows every input of a key and could commit it first. A restore that brings back an older tenant file
-- keeps this row, so the window made again counts nothing twice.
CREATE TABLE committed_windows (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  window_key TEXT NOT NULL,
  -- When the effects were applied, in Unix milliseconds: a row from before the server's boot is in the bucket once
  -- each file has had a whole pass since the boot (server/chats).
  committed_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, window_key)
) STRICT, WITHOUT ROWID;
