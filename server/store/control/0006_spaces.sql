-- Spaces, their members, the chats each member assigns and how long each Space is paid for (RFC §7.6), and each
-- user's state version (RFC §7.8). Only server/authz reads space_members and space_assignments (tools/authzcheck):
-- every decision on who may read or change what is its own.

-- A Space: a paid group whose members read the memories of the chats each assigns (SP-3).
CREATE TABLE spaces (
  -- The id its creator made, a random UUID, which a retry of Create sends again.
  id TEXT PRIMARY KEY,
  -- The name members see.
  name TEXT NOT NULL,
  -- The plan chosen: its seats and its monthly quota (BI-1).
  plan TEXT NOT NULL CHECK (plan IN ('personal', 'team', 'company', 'enterprise') /* enum api.v1.Plan */),
  -- When it was created, in Unix milliseconds.
  created_at INTEGER NOT NULL
) STRICT;

-- A member of a Space: their role (SP-6) and their Select All (C55).
CREATE TABLE space_members (
  space_id TEXT NOT NULL REFERENCES spaces (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member') /* enum api.v1.Role */),
  -- When they joined, in Unix milliseconds.
  joined_at INTEGER NOT NULL,
  -- When they turned Select All on, in Unix milliseconds, so every chat they register is assigned; 0 while it is off.
  select_all_since INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (space_id, user_id)
) STRICT;

-- A user's Spaces.
CREATE INDEX space_members_user ON space_members (user_id);

-- A chat a member assigned to a Space one by one, by its chat key. A member's assignments go with their membership.
CREATE TABLE space_assignments (
  space_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  chat_key TEXT NOT NULL,
  -- When it was assigned, in Unix milliseconds: a chat's funding Space is the one it was assigned to first (C48).
  assigned_at INTEGER NOT NULL,
  PRIMARY KEY (space_id, owner_id, chat_key),
  FOREIGN KEY (space_id, owner_id) REFERENCES space_members (space_id, user_id) ON DELETE CASCADE
) STRICT;

-- An owner's chat in every Space it is assigned to.
CREATE INDEX space_assignments_chat ON space_assignments (owner_id, chat_key);

-- How long a Space is paid for. A Space with no row is not.
CREATE TABLE entitlements (
  space_id TEXT PRIMARY KEY REFERENCES spaces (id) ON DELETE CASCADE,
  -- When the paid period ends, in Unix milliseconds; NULL for a grant with no end, such as staging's for a dev
  -- sign-in's Space.
  until INTEGER
) STRICT;

-- Each user's state version (RFC §7.8), bumped in every transaction that changes what GetState answers them.
CREATE TABLE state_versions (
  user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  -- Drawn from the clock, in Unix microseconds, and above the version before. A restore loses at most the bumps of a
  -- pass, and the clock has moved past them by the time it serves, so no later state gets a version a device holds.
  version INTEGER NOT NULL
) STRICT;
