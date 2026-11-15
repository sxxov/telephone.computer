-- What the rest of SpaceService keeps (RFC §7.6, SP-5): a Space's icon colour and memory import, its invites by email
-- and by link, the requests to join waiting for an answer, the chats each user's devices registered, and the email a
-- user last signed in with, which an invite is matched to. server/spaces owns these tables, server/identity the email.

-- The digest of the verified email the user last signed in with (shared/digest's Email), which an invite to that
-- address matches; empty while their provider vouched for none. The server never keeps the address itself.
ALTER TABLE users ADD COLUMN email_digest TEXT NOT NULL DEFAULT '';

CREATE INDEX users_email_digest ON users (email_digest) WHERE email_digest != '';

-- The icon's colour (C135).
ALTER TABLE spaces ADD COLUMN color TEXT NOT NULL DEFAULT 'blue'
  CHECK (color IN ('blue', 'orange', 'green', 'purple', 'pink', 'teal') /* enum api.v1.SpaceColor */);

-- Whether its owner or an admin paused its memory import (HI-3): 1 while paused.
ALTER TABLE spaces ADD COLUMN history_paused INTEGER NOT NULL DEFAULT 0;

-- When its owner or an admin last let its memory import go past the history share, in Unix milliseconds; 0 if never.
ALTER TABLE spaces ADD COLUMN history_continued_at INTEGER NOT NULL DEFAULT 0;

-- An invite by email (SP-5): it grants nothing until the person it names joins.
CREATE TABLE space_invites (
  -- A random UUID, which Join takes.
  id TEXT PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES spaces (id) ON DELETE CASCADE,
  -- The address as the inviter wrote it, shown to the Space's owner and admins, and where its email goes.
  email TEXT NOT NULL,
  -- Its digest (shared/digest's Email), which the invitee's users.email matches.
  email_digest TEXT NOT NULL,
  -- When it was made or last renewed, and when it stops working, in Unix milliseconds.
  invited_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  UNIQUE (space_id, email_digest)
) STRICT;

-- The invites to one address, which GetState shows its user.
CREATE INDEX space_invites_email ON space_invites (email_digest, expires_at);

-- A Space's invite link (SP-5): at most one, which a new one replaces.
CREATE TABLE space_links (
  space_id TEXT PRIMARY KEY REFERENCES spaces (id) ON DELETE CASCADE,
  -- The digest of its token (shared/digest's InviteLink). Only the link holds the token.
  token TEXT NOT NULL UNIQUE,
  -- When it stops working, in Unix milliseconds.
  expires_at INTEGER NOT NULL
) STRICT;

-- A request to join through a Space's link, waiting for its owner or an admin.
CREATE TABLE space_join_requests (
  space_id TEXT NOT NULL REFERENCES spaces (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  -- When they asked, in Unix milliseconds.
  requested_at INTEGER NOT NULL,
  PRIMARY KEY (space_id, user_id)
) STRICT, WITHOUT ROWID;

-- A chat a user's device registered (RegisterChats): what Select All covers, frozen into the explicit list when one is
-- taken out (C55), and who holds a canonical chat, which doorbells follow (RFC §7.8).
CREATE TABLE chats (
  owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  -- chatkey.Of: the chat as the owner's account sees it.
  chat_key TEXT NOT NULL,
  -- chatkey.CanonicalID: the conversation every participant shares.
  canonical_id TEXT NOT NULL,
  -- When it was first registered, in Unix milliseconds.
  registered_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, chat_key)
) STRICT, WITHOUT ROWID;

-- Everyone who holds a canonical chat.
CREATE INDEX chats_canonical ON chats (canonical_id);
