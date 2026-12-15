-- name: ReadMembership :one
-- A user's role in a Space, and since when their Select All is on (0 while it is off).
SELECT role, select_all_since FROM space_members WHERE space_id = @space_id AND user_id = @user_id;

-- name: ListFunding :many
-- What a user's Spaces fund at now (C17, C48, C153), and the one place a Space is paid for at now: its paid period has
-- no end, or ends after now. Each row's kind, of_space, says what it is: a Space's own row for each Space of theirs
-- paid for now, with no chat key, its end, and since when their Select All is on there (0 while it is off); then a
-- chat's row for each chat they assigned one by one to such a Space, since its assignment. Rows come in the order of
-- since, then Space, so a chat's funding Space, the one it was assigned to first (C48), is the Space of the first row
-- that names it or turns Select All on. of_space is a comparison in the first select, which sqlc types bool for the
-- union's column.
WITH paid AS (
  SELECT m.space_id, m.select_all_since, e.until FROM space_members AS m
  JOIN entitlements AS e ON e.space_id = m.space_id
  WHERE m.user_id = @user_id AND (e.until IS NULL OR e.until > CAST(@now AS INTEGER))
)
SELECT p.space_id IS NOT NULL AS of_space, p.space_id, '' AS chat_key, p.select_all_since AS since, p.until
FROM paid AS p
UNION ALL
SELECT 0 AS of_space, a.space_id, a.chat_key, a.assigned_at AS since, p.until FROM space_assignments AS a
JOIN paid AS p ON p.space_id = a.space_id
WHERE a.owner_id = @user_id
ORDER BY since, space_id;

-- name: ListSharing :many
-- What a user's Spaces share of theirs by membership and assignment alone, paid for or not: ListFunding's rows with its
-- entitlement clause lifted, in its order and of its kinds. A revocation decides by it which of a Space's reply options
-- lost their chat (RFC 7.6), so a lapse, which writes nothing, takes none away (SP-8). It decides no read.
SELECT 1 AS of_space, m.space_id, '' AS chat_key, m.select_all_since AS since FROM space_members AS m
WHERE m.user_id = @user_id
UNION ALL
SELECT 0 AS of_space, a.space_id, a.chat_key, a.assigned_at AS since FROM space_assignments AS a
JOIN space_members AS m ON m.space_id = a.space_id AND m.user_id = a.owner_id
WHERE a.owner_id = @user_id
ORDER BY since, space_id;

-- name: ListUserSpaces :many
-- The Spaces a user is a member of, oldest first, each with the user's role and Select All. Which are paid for is
-- ListFunding's to say.
SELECT s.id, s.name, s.plan, s.color, s.history_paused, s.history_continued_at, m.role, m.select_all_since
FROM space_members AS m
JOIN spaces AS s ON s.id = m.space_id
WHERE m.user_id = @user_id
ORDER BY s.created_at, s.id;

-- name: ListUserSpaceMembers :many
-- Every member of each Space a user is a member of, in the order they joined.
SELECT m.space_id, m.user_id, m.role, m.joined_at FROM space_members AS m
WHERE m.space_id IN (SELECT mine.space_id FROM space_members AS mine WHERE mine.user_id = @user_id)
ORDER BY m.space_id, m.joined_at, m.user_id;

-- name: ListUserAssignments :many
-- The chats a user assigned one by one, in each Space.
SELECT space_id, chat_key FROM space_assignments WHERE owner_id = @user_id ORDER BY space_id, chat_key;

-- name: ListManagedInvites :many
-- The live invites by email of each Space a user is its owner or an admin of, oldest first.
SELECT i.space_id, i.id, i.email, i.expires_at FROM space_invites AS i
JOIN space_members AS m ON m.space_id = i.space_id
WHERE m.user_id = @user_id AND m.role IN ('owner', 'admin') AND i.expires_at > CAST(@now AS INTEGER)
ORDER BY i.space_id, i.invited_at, i.id;

-- name: ListManagedJoinRequests :many
-- The requests to join waiting in each Space a user is its owner or an admin of, oldest first.
SELECT r.space_id, r.user_id, r.requested_at FROM space_join_requests AS r
JOIN space_members AS m ON m.space_id = r.space_id
WHERE m.user_id = @user_id AND m.role IN ('owner', 'admin')
ORDER BY r.space_id, r.requested_at, r.user_id;

-- name: ListManagedLinks :many
-- The live invite link of each Space a user is its owner or an admin of.
SELECT l.space_id, l.expires_at FROM space_links AS l
JOIN space_members AS m ON m.space_id = l.space_id
WHERE m.user_id = @user_id AND m.role IN ('owner', 'admin') AND l.expires_at > CAST(@now AS INTEGER);

-- name: ListInvitations :many
-- The live invites to the email a user last signed in with, to Spaces they are no member of, oldest first.
SELECT i.id, i.space_id, s.name, i.expires_at FROM space_invites AS i
JOIN spaces AS s ON s.id = i.space_id
JOIN users AS u ON u.email_digest = i.email_digest
WHERE u.id = @user_id AND u.email_digest != '' AND i.expires_at > CAST(@now AS INTEGER)
  AND NOT EXISTS (SELECT 1 FROM space_members AS m WHERE m.space_id = i.space_id AND m.user_id = u.id)
ORDER BY i.invited_at, i.id;

-- name: ReadSpaceSeats :one
-- A Space's plan, and how many members it has, which the plan's seats cap (BI-3): what Usage shows too.
SELECT s.plan, (SELECT count(*) FROM space_members AS m WHERE m.space_id = s.id) AS members
FROM spaces AS s WHERE s.id = @space_id;

-- name: AddMember :execrows
-- Adds a member. One who is a member already keeps their role, and no row is written.
INSERT INTO space_members (space_id, user_id, role, joined_at) VALUES (@space_id, @user_id, @role, @joined_at)
ON CONFLICT (space_id, user_id) DO NOTHING;

-- name: RemoveMember :execrows
-- Takes a member out, and their assignments with them (the cascade).
DELETE FROM space_members WHERE space_id = @space_id AND user_id = @user_id;

-- name: SetRole :execrows
-- Gives a member a role. No row is written when they hold it already, or are no member.
UPDATE space_members SET role = @role WHERE space_id = @space_id AND user_id = @user_id AND role != @role;

-- name: AssignChat :execrows
-- Assigns a member's chat to a Space. A chat assigned already keeps the time it was first assigned, and no row is
-- written.
INSERT INTO space_assignments (space_id, owner_id, chat_key, assigned_at)
VALUES (@space_id, @owner_id, @chat_key, @assigned_at)
ON CONFLICT (space_id, owner_id, chat_key) DO NOTHING;

-- name: UnassignChat :execrows
DELETE FROM space_assignments WHERE space_id = @space_id AND owner_id = @owner_id AND chat_key = @chat_key;

-- name: SelectAllOn :execrows
-- Turns a member's Select All on. One that is on already keeps the time it was turned on, and no row is written.
UPDATE space_members SET select_all_since = @since
WHERE space_id = @space_id AND user_id = @user_id AND select_all_since = 0;

-- name: SelectAllOff :execrows
-- Turns a member's Select All off. No row is written when it is off.
UPDATE space_members SET select_all_since = 0
WHERE space_id = @space_id AND user_id = @user_id AND select_all_since != 0;

-- name: ListMemberIDs :many
-- The users who are members of a Space.
SELECT user_id FROM space_members WHERE space_id = @space_id ORDER BY user_id;

-- name: DeleteSpace :execrows
-- Deletes a Space, and through the cascade its members, assignments, invites, link, requests and entitlement.
DELETE FROM spaces WHERE id = @id;

-- name: ListCandidates :many
-- Every chat a Space's members assigned to it: one by one, or each they registered while their Select All is on (C55).
-- The candidates ListSharedChats decides over; it decides nothing.
SELECT a.owner_id, a.chat_key FROM space_assignments AS a WHERE a.space_id = @space_id
UNION
SELECT c.owner_id, c.chat_key FROM space_members AS m
JOIN chats AS c ON c.owner_id = m.user_id
WHERE m.space_id = @space_id AND m.select_all_since != 0
ORDER BY owner_id, chat_key;
