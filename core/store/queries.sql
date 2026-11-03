-- core.sqlite's queries, which sqlc types into gen/ (package coredb). Writes run through Store.Write, reads through
-- Store.Read or an observed query. The core API names a chat by its key; the rows name it by chat.id.

-- name: InsertAccount :one
INSERT INTO account (network, login_id, self_id, name) VALUES (?, ?, ?, ?) RETURNING id;

-- name: InsertChat :exec
INSERT INTO chat (key, account_id, kind, title, capabilities) VALUES (?, ?, ?, ?, ?);

-- name: UpsertPerson :exec
INSERT INTO person (network, id, pn, saved_name, push_name, business_name) VALUES (?, ?, ?, ?, ?, ?)
ON CONFLICT (network, id) DO UPDATE SET
  pn = excluded.pn, saved_name = excluded.saved_name, push_name = excluded.push_name,
  business_name = excluded.business_name;

-- InsertMessage writes a message part with its chat's next seq, which message_seq then records on the chat.
-- name: InsertMessage :one
INSERT INTO message (
  chat_id, source_id, part, sort_ts, seq, sender, from_me, text, markup, reply_to, media_json, status, command_id
)
SELECT
  c.id, @source_id, @part, @sort_ts, c.last_seq + 1, @sender, @from_me, @text, @markup, @reply_to, @media_json,
  @status, @command_id
FROM chat AS c WHERE c.key = @chat_key
RETURNING rowid;

-- name: SetMessageStatus :exec
UPDATE message SET status = ? WHERE rowid = ?;

-- name: EditMessage :exec
UPDATE message SET text = ?, markup = ?, edited_ts = ? WHERE rowid = ?;

-- name: DeleteMessage :exec
DELETE FROM message WHERE rowid = ?;

-- TimelinePosition is where a row sits in its chat's timeline.
-- name: TimelinePosition :one
SELECT m.sort_ts, m.seq FROM message AS m JOIN chat AS c ON c.id = m.chat_id
WHERE c.key = @chat_key AND m.rowid = @rowid;

-- TimelineAtOrBefore is a chat's rows at or before a position, newest first: with the largest position, its newest
-- rows.
-- name: TimelineAtOrBefore :many
SELECT m.rowid, m.sort_ts, m.seq, m.from_me, m.text, m.status, coalesce(p.display_name, '') AS sender_name
FROM chat AS c
JOIN account AS a ON a.id = c.account_id
JOIN message AS m ON m.chat_id = c.id
LEFT JOIN person AS p ON p.network = a.network AND p.id = m.sender
WHERE c.key = @chat_key AND (m.sort_ts, m.seq) <= (@sort_ts, @seq)
ORDER BY m.sort_ts DESC, m.seq DESC
LIMIT @limit;

-- TimelineAfter is a chat's rows after a position, oldest first.
-- name: TimelineAfter :many
SELECT m.rowid, m.sort_ts, m.seq, m.from_me, m.text, m.status, coalesce(p.display_name, '') AS sender_name
FROM chat AS c
JOIN account AS a ON a.id = c.account_id
JOIN message AS m ON m.chat_id = c.id
LEFT JOIN person AS p ON p.network = a.network AND p.id = m.sender
WHERE c.key = @chat_key AND (m.sort_ts, m.seq) > (@sort_ts, @seq)
ORDER BY m.sort_ts, m.seq
LIMIT @limit;

-- SearchMessages finds the messages matching a searchtext.Plan, newest first: match is its Match, and confirm its
-- Confirm as a JSON array of strings, each of which a message's text must contain.
-- name: SearchMessages :many
SELECT m.rowid FROM message AS m
WHERE m.rowid IN (SELECT message_fts.rowid FROM message_fts WHERE message_fts.text MATCH @match)
  AND NOT EXISTS (SELECT 1 FROM json_each(CAST(@confirm AS TEXT)) AS c WHERE instr(m.text, c.value) = 0)
ORDER BY m.sort_ts DESC, m.seq DESC
LIMIT @limit;
