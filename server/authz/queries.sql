-- name: Membership :one
-- A user's role in a Space, and since when their Select All is on (0 while it is off).
SELECT role, select_all_since FROM space_members WHERE space_id = @space_id AND user_id = @user_id;

-- name: Readable :one
-- Whether reader may read through a Space, at now, the memories owner keeps of a chat: both are its members, it is
-- paid for, and owner assigned the chat to it, one by one or by Select All (C17, C45).
SELECT EXISTS (
  SELECT 1 FROM space_members AS reader
  JOIN space_members AS owner ON owner.space_id = reader.space_id
  JOIN entitlements AS paid ON paid.space_id = reader.space_id
  WHERE reader.space_id = @space_id AND reader.user_id = @reader AND owner.user_id = @owner
    AND (paid.until IS NULL OR paid.until > CAST(@now AS INTEGER))
    AND (owner.select_all_since > 0 OR EXISTS (
      SELECT 1 FROM space_assignments AS a
      WHERE a.space_id = owner.space_id AND a.owner_id = owner.user_id AND a.chat_key = @chat_key
    ))
) AS readable;

-- name: FundingSpace :one
-- The Space that funds processing an owner's chat at now (C48): of the paid Spaces it is assigned to, one by one or by
-- Select All, the one it was assigned to first.
SELECT m.space_id FROM space_members AS m
JOIN entitlements AS paid ON paid.space_id = m.space_id
LEFT JOIN space_assignments AS a ON a.space_id = m.space_id AND a.owner_id = m.user_id AND a.chat_key = @chat_key
WHERE m.user_id = @owner AND (paid.until IS NULL OR paid.until > CAST(@now AS INTEGER))
  AND (a.assigned_at IS NOT NULL OR m.select_all_since > 0)
ORDER BY CASE
  WHEN a.assigned_at IS NULL THEN m.select_all_since
  WHEN m.select_all_since = 0 THEN a.assigned_at
  ELSE min(a.assigned_at, m.select_all_since)
END, m.space_id
LIMIT 1;

-- name: UserSpaces :many
-- The Spaces a user is a member of, oldest first: each with the user's role and Select All, and its paid period while
-- it is paid for at now, as Readable and FundingSpace count it.
SELECT s.id, s.name, s.plan, m.role, m.select_all_since, paid.space_id IS NOT NULL AS paid, paid.until
FROM space_members AS m
JOIN spaces AS s ON s.id = m.space_id
LEFT JOIN entitlements AS paid ON paid.space_id = s.id
  AND (paid.until IS NULL OR paid.until > CAST(@now AS INTEGER))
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
