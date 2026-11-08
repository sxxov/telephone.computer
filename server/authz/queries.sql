-- name: Membership :one
-- A user's role in a Space, and since when their Select All is on (0 while it is off).
SELECT role, select_all_since FROM space_members WHERE space_id = @space_id AND user_id = @user_id;

-- name: Funding :many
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

-- name: UserSpaces :many
-- The Spaces a user is a member of, oldest first, each with the user's role and Select All. Which are paid for is
-- Funding's to say.
SELECT s.id, s.name, s.plan, m.role, m.select_all_since
FROM space_members AS m
JOIN spaces AS s ON s.id = m.space_id
WHERE m.user_id = @user_id
ORDER BY s.created_at, s.id;

-- name: UserSpaceMembers :many
-- Every member of each Space a user is a member of, in the order they joined.
SELECT m.space_id, m.user_id, m.role, m.joined_at FROM space_members AS m
WHERE m.space_id IN (SELECT mine.space_id FROM space_members AS mine WHERE mine.user_id = @user_id)
ORDER BY m.space_id, m.joined_at, m.user_id;

-- name: UserAssignments :many
-- The chats a user assigned one by one, in each Space.
SELECT space_id, chat_key FROM space_assignments WHERE owner_id = @user_id ORDER BY space_id, chat_key;
