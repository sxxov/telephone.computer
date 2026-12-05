-- Each chat's draft (RFC §5.4, CH-8): what the user half-typed in its composer and the row they were replying to, kept
-- in the core so it survives a kill and is the same in every Space view. It is raw text at rest that only the phone
-- holds: nothing syncs it, and a chat's delete, and so its account's, takes its draft with it. A chat with no draft has
-- no row.
CREATE TABLE draft (
  chat_id INTEGER PRIMARY KEY REFERENCES chat (id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  -- The timeline key of the row the draft replies to, or ''.
  reply_to TEXT NOT NULL,
  -- The revision of the write that made the row: a write at or below it changes nothing, so a screen that closed
  -- cannot overwrite what a newer one wrote.
  revision INTEGER NOT NULL
) STRICT;
