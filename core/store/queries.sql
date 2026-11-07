-- core.sqlite's queries, which sqlc types into gen/ (package coredb). Writes run through Store.Write, reads through
-- Store.Read or an observed query. The core API names a chat by its key; the rows name it by chat.id.

-- Account is the id of a network's login, made on first use: the Matrix side names a login by its network and id.
-- name: Account :one
INSERT INTO account (network, login_id) VALUES (?, ?)
ON CONFLICT (network, login_id) DO UPDATE SET login_id = excluded.login_id
RETURNING id;

-- SetAccountState records a login's last bridge state, and its name unless the state names none.
-- name: SetAccountState :exec
UPDATE account SET state = @state, name = coalesce(nullif(CAST(@name AS TEXT), ''), name) WHERE id = @id;

-- UpsertChat writes a chat as its room was made, and returns its id. A chat with the key keeps its id and rows, and
-- takes the new room's state.
-- name: UpsertChat :one
INSERT INTO chat (key, account_id, kind, title, avatar, capabilities, shared) VALUES (?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (key) DO UPDATE SET
  kind = excluded.kind, title = excluded.title, avatar = excluded.avatar, capabilities = excluded.capabilities,
  shared = excluded.shared
RETURNING id;

-- name: SetChatTitle :exec
UPDATE chat SET title = ? WHERE id = ?;

-- name: SetChatAvatar :exec
UPDATE chat SET avatar = ? WHERE id = ?;

-- name: SetChatKind :exec
UPDATE chat SET kind = ? WHERE id = ?;

-- name: SetChatCapabilities :exec
UPDATE chat SET capabilities = ? WHERE id = ?;

-- name: DeleteChat :exec
DELETE FROM chat WHERE id = ?;

-- SetPerson writes a person's whole profile.
-- name: SetPerson :exec
INSERT INTO person (network, id, name, pn, avatar) VALUES (?, ?, ?, ?, ?)
ON CONFLICT (network, id) DO UPDATE SET name = excluded.name, pn = excluded.pn, avatar = excluded.avatar;

-- name: SetPersonName :exec
INSERT INTO person (network, id, name) VALUES (?, ?, ?)
ON CONFLICT (network, id) DO UPDATE SET name = excluded.name;

-- name: SetPersonAvatar :exec
INSERT INTO person (network, id, avatar) VALUES (?, ?, ?)
ON CONFLICT (network, id) DO UPDATE SET avatar = excluded.avatar;

-- name: SetPersonNumber :exec
INSERT INTO person (network, id, pn) VALUES (?, ?, ?)
ON CONFLICT (network, id) DO UPDATE SET pn = excluded.pn;

-- Person is a person's row.
-- name: Person :one
SELECT * FROM person WHERE network = ? AND id = ?;

-- PinChat pins a chat above its account's other pinned chats and takes it out of the archive. A pinned chat keeps its
-- place.
-- name: PinChat :exec
UPDATE chat SET archived = 0, pinned_rank = coalesce(pinned_rank, (
  SELECT coalesce(min(p.pinned_rank), 0) - 1 FROM chat AS p WHERE p.account_id = chat.account_id
))
WHERE chat.id = @id;

-- ArchiveChat archives a chat, which unpins it.
-- name: ArchiveChat :exec
UPDATE chat SET archived = 1, pinned_rank = NULL WHERE id = ?;

-- UntagChat neither pins nor archives a chat.
-- name: UntagChat :exec
UPDATE chat SET archived = 0, pinned_rank = NULL WHERE id = ?;

-- name: MuteChat :exec
UPDATE chat SET muted_until = ? WHERE id = ?;

-- name: MarkChatUnread :exec
UPDATE chat SET marked_unread = ? WHERE id = ?;

-- NoteMessages adds a chat's new messages to its unread count, and moves its last activity to its newest.
-- name: NoteMessages :exec
UPDATE chat SET unread = unread + @unread, sort_ts = max(sort_ts, CAST(@sort_ts AS INTEGER)) WHERE id = @id;

-- ChatKind is a chat's kind: its room type, as bridgev2 gives it.
-- name: ChatKind :one
SELECT kind FROM chat WHERE id = ?;

-- ChatEnd is where a chat's timeline ends: when its newest message was sent, and the seq of its last part written.
-- Every part the chat holds is at or before it, and every part written next is after it.
-- name: ChatEnd :one
SELECT sort_ts, last_seq FROM chat WHERE id = ?;

-- UnreadAfter is the one rule of a chat's unread count: the messages it received after a position in its timeline,
-- each once whatever its parts, as a Meta album sends one. A message counts when the user received it rather than
-- sent it, and the chat holds none of its parts at or before the position: one with a part there is one the user saw.
-- Reactions, edits, deletes and bridgev2's notices add no part, so they never count.
-- name: UnreadAfter :one
SELECT count(DISTINCT m.source_id) FROM message AS m
WHERE m.chat_id = @chat_id AND NOT m.from_me AND (m.sort_ts, m.seq) > (@sort_ts, @seq) AND NOT EXISTS (
  SELECT 1 FROM message AS o WHERE o.chat_id = m.chat_id AND o.source_id = m.source_id
    AND (o.sort_ts, o.seq) <= (@sort_ts, @seq)
);

-- PartPosition is where a chat's message part sits in its timeline.
-- name: PartPosition :one
SELECT sort_ts, seq FROM message WHERE chat_id = ? AND source_id = ? AND part = ?;

-- ReadChat is a chat read on any device: it is no longer marked unread, and its unread count is what is left unread.
-- name: ReadChat :exec
UPDATE chat SET marked_unread = 0, unread = ? WHERE id = ?;

-- ReadPartsTo moves a chat's parts, the user's own or those they received, up to one of its parts to status read
-- when their status is one of the two given.
-- name: ReadPartsTo :exec
UPDATE message SET status = @read
WHERE message.chat_id = @chat_id AND message.from_me = @from_me AND message.status IN (@was, @or_was) AND EXISTS (
  SELECT 1 FROM message AS t WHERE t.chat_id = @chat_id AND t.source_id = @source_id AND t.part = @part
    AND (message.sort_ts, message.seq) <= (t.sort_ts, t.seq)
);

-- InsertMessage writes a message part with its chat's next seq, which message_seq then records on the chat. A part
-- the chat already holds is kept as it is, and no row is returned.
-- name: InsertMessage :one
INSERT INTO message (
  chat_id, source_id, part, sort_ts, seq, sender, from_me, text, markup, reply_to, media_json, status, command_id
)
SELECT
  c.id, @source_id, @part, @sort_ts, c.last_seq + 1, @sender, @from_me, @text, @markup, @reply_to, @media_json,
  @status, @command_id
FROM chat AS c WHERE c.id = @chat_id
ON CONFLICT (chat_id, source_id, part) DO NOTHING
RETURNING rowid;

-- EditPart replaces a message part's content, as its sender edited it.
-- name: EditPart :exec
UPDATE message SET text = @text, markup = @markup, media_json = @media_json, edited_ts = @edited_ts
WHERE chat_id = @chat_id AND source_id = @source_id AND part = @part;

-- DeletePart deletes a message part for everyone: its row stays, without its content.
-- name: DeletePart :exec
UPDATE message SET deleted = 1, text = '', markup = '', media_json = ''
WHERE chat_id = ? AND source_id = ? AND part = ?;

-- SetPartStatus moves a message part to status when its status is was: a status only moves forward.
-- name: SetPartStatus :exec
UPDATE message SET status = @status WHERE chat_id = @chat_id AND source_id = @source_id AND part = @part AND status = @was;

-- UpsertReaction writes a sender's reaction, which replaces theirs with the same emoji id.
-- name: UpsertReaction :exec
INSERT INTO reaction (chat_id, source_id, sender, emoji_id, emoji, ts) VALUES (?, ?, ?, ?, ?, ?)
ON CONFLICT (chat_id, source_id, sender, emoji_id) DO UPDATE SET emoji = excluded.emoji, ts = excluded.ts;

-- name: DeleteReaction :exec
DELETE FROM reaction WHERE chat_id = ? AND source_id = ? AND sender = ? AND emoji_id = ?;

-- UpsertReceipt moves a reader's receipt of a kind on to a message, unless the receipt it holds is newer.
-- name: UpsertReceipt :exec
INSERT INTO receipt (chat_id, reader, kind, source_id, ts) VALUES (?, ?, ?, ?, ?)
ON CONFLICT (chat_id, reader, kind) DO UPDATE SET source_id = excluded.source_id, ts = excluded.ts
WHERE excluded.ts >= receipt.ts;

-- ChatReceipts are a chat's receipts, by reader and kind.
-- name: ChatReceipts :many
SELECT * FROM receipt WHERE chat_id = ? ORDER BY reader, kind;

-- SentPart is a send from this device that the network took: its row takes the network's ids and moves to sent.
-- name: SentPart :exec
UPDATE message SET source_id = @source_id, part = @part, status = @sent
WHERE rowid = @rowid AND chat_id = @chat_id AND status IN (@pending, @waiting);

-- FailPart is a send from this device that the network refused.
-- name: FailPart :exec
UPDATE message SET status = @status, failure = @failure
WHERE rowid = @rowid AND chat_id = @chat_id AND status IN (@pending, @waiting);

-- AccountOf is a network login's account.
-- name: AccountOf :one
SELECT * FROM account WHERE network = ? AND login_id = ?;

-- Chat is a chat's row, by its key.
-- name: Chat :one
SELECT * FROM chat WHERE key = ?;

-- ChatParts are a chat's message parts, oldest first.
-- name: ChatParts :many
SELECT * FROM message WHERE chat_id = ? ORDER BY sort_ts, seq;

-- ChatReactions are a chat's reactions, by message, sender and emoji.
-- name: ChatReactions :many
SELECT * FROM reaction WHERE chat_id = ? ORDER BY source_id, sender, emoji;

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

-- MessagesToPlan is a chat's rows written after seq after, in the order they were written: what the sync planner has
-- not read yet (core/sync).
-- name: MessagesToPlan :many
SELECT m.rowid, m.source_id, m.part, m.sort_ts, m.seq, m.text, m.status, m.deleted
FROM message AS m WHERE m.chat_id = @chat_id AND m.seq > @after
ORDER BY m.seq
LIMIT @limit;
