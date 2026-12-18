-- core.sqlite's queries, which sqlc types into gen/ (package coredb). Writes run through Store.Write, reads through
-- Store.Read or an observed query. The core API names a chat by its key; the rows name it by chat.id.

-- ReadAccount returns the id of a network's account, made on first use: the Matrix side names an account by its network
-- and id.
-- name: ReadAccount :one
INSERT INTO account (network, login_id) VALUES (?, ?)
ON CONFLICT (network, login_id) DO UPDATE SET login_id = excluded.login_id
RETURNING id;

-- ListAccountLogins returns the id of each of a network's accounts.
-- name: ListAccountLogins :many
SELECT login_id FROM account WHERE network = ?;

-- ListAccounts returns every account in the order the accounts were linked, which their ids are (account's
-- linkRun.run records each as its link completes). It names its columns: an observed read that selected last_data_at,
-- which every event from the network writes, would read again and again for nothing new.
-- name: ListAccounts :many
SELECT network, login_id, name, state FROM account ORDER BY id;

-- ListPushAccounts returns each account's push reference, NULL before its first registration, and the digest of the
-- gateway token its endpoint was last given for.
-- name: ListPushAccounts :many
SELECT id, push_reference, push_token_digest FROM account ORDER BY id;

-- KeepAccountPushReference gives an account reference unless it holds one already, and returns the one it holds.
-- name: KeepAccountPushReference :one
UPDATE account SET push_reference = coalesce(push_reference, CAST(@reference AS TEXT)) WHERE id = @id
RETURNING CAST(push_reference AS TEXT);

-- SetAccountPushTokenDigest records the digest of the gateway token an account's endpoint was given for.
-- name: SetAccountPushTokenDigest :exec
UPDATE account SET push_token_digest = @push_token_digest WHERE id = @id;

-- ForgetPushTokenDigests forgets for which token every account's endpoint was given, keeping each reference: the
-- endpoints were a device's whose session ended, and our server deleted them with it.
-- name: ForgetPushTokenDigests :exec
UPDATE account SET push_token_digest = '';

-- DeleteAccount removes an account, cascading to its chats and messages.
-- name: DeleteAccount :exec
DELETE FROM account WHERE network = ? AND login_id = ?;

-- DeleteUnusedPeople removes a network's person rows that no chat of the network's accounts names: as a message's
-- sender or the sender it quotes, a reaction's sender or a receipt's reader. Run after DeleteAccount, it takes the
-- people only the deleted account's chats named.
-- name: DeleteUnusedPeople :exec
DELETE FROM person WHERE person.network = @network AND person.id NOT IN (
  SELECT m.sender FROM message AS m JOIN chat AS c ON c.id = m.chat_id JOIN account AS a ON a.id = c.account_id
  WHERE a.network = @network
  UNION SELECT m.quote_sender FROM message AS m JOIN chat AS c ON c.id = m.chat_id
  JOIN account AS a ON a.id = c.account_id WHERE a.network = @network
  UNION SELECT r.sender FROM reaction AS r JOIN chat AS c ON c.id = r.chat_id JOIN account AS a ON a.id = c.account_id
  WHERE a.network = @network
  UNION SELECT r.reader FROM receipt AS r JOIN chat AS c ON c.id = r.chat_id JOIN account AS a ON a.id = c.account_id
  WHERE a.network = @network
);

-- SetAccountState records an account's last bridge state, and its name unless the state names none.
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

-- SetChatMembership is the account's membership in the room, as a member event of the account states it.
-- name: SetChatMembership :exec
UPDATE chat SET membership = ? WHERE id = ?;

-- SetChatPowerLevels is the room's power levels, as JSON, with the level a message needs and the account's own.
-- name: SetChatPowerLevels :exec
UPDATE chat SET power_levels = ?, message_level = ?, own_level = ? WHERE id = ?;

-- ReadChatRoomRules returns what the room states of who may post: the account's membership and the power levels as
-- JSON.
-- name: ReadChatRoomRules :one
SELECT membership, power_levels FROM chat WHERE id = ?;

-- ReadChatPostingRights returns what decides whether the account may post in a chat: its membership, the level a
-- message needs and the account's own.
-- name: ReadChatPostingRights :one
SELECT membership, message_level, own_level FROM chat WHERE id = ?;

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

-- ReadPerson returns a person's row.
-- name: ReadPerson :one
SELECT * FROM person WHERE network = ? AND id = ?;

-- ListContacts returns the contacts an account's connector listed, a JSON array of {id, name, pn, avatar}, as the
-- contact picker lists them. Each is drawn from their person row on the network where it has what the connector listed,
-- since that row follows them; else from the listing. A contact listed twice is listed once, as their first entry has
-- them (min picks the row the other columns come from), so keys are unique. They go by name whatever its case, then by
-- id, so the order is total. A contact with neither name nor number has nothing to draw.
-- name: ListContacts :many
SELECT CAST(c.id AS TEXT) AS id, CAST(c.name AS TEXT) AS name, CAST(c.pn AS TEXT) AS pn,
  CAST(c.avatar AS TEXT) AS avatar, CAST(coalesce(nullif(c.name, ''), c.pn) AS TEXT) AS display_name
FROM (
  SELECT json_extract(j.value, '$.id') AS id, min(j.key) AS entry,
    coalesce(nullif(p.name, ''), json_extract(j.value, '$.name'), '') AS name,
    coalesce(nullif(p.pn, ''), json_extract(j.value, '$.pn'), '') AS pn,
    coalesce(nullif(p.avatar, ''), json_extract(j.value, '$.avatar'), '') AS avatar
  FROM json_each(CAST(@contacts AS TEXT)) AS j
  LEFT JOIN person AS p ON p.network = @network AND p.id = json_extract(j.value, '$.id')
  GROUP BY json_extract(j.value, '$.id')
) AS c
WHERE coalesce(nullif(c.name, ''), c.pn) != ''
ORDER BY display_name COLLATE NOCASE, c.id
LIMIT @limit;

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

-- ReadChatKind returns a chat's kind: its room type, as bridgev2 gives it.
-- name: ReadChatKind :one
SELECT kind FROM chat WHERE id = ?;

-- ReadChatEnd returns where a chat's timeline ends: when its newest message was sent, and the seq of its last part
-- written. Every part the chat holds is at or before it, and every part written next is after it.
-- name: ReadChatEnd :one
SELECT sort_ts, last_seq FROM chat WHERE id = ?;

-- CountUnreadAfter holds the one rule of a chat's unread count: the messages it received after a position in its
-- timeline, each once whatever its parts, as a Meta album sends one. A message counts when the user received it rather
-- than sent it, and the chat holds none of its parts at or before the position: one with a part there is one the user
-- saw. Reactions, edits, deletes and bridgev2's notices add no part, so they never count.
-- name: CountUnreadAfter :one
SELECT count(DISTINCT m.source_id) FROM message AS m
WHERE m.chat_id = @chat_id AND NOT m.from_me AND (m.sort_ts, m.seq) > (@sort_ts, @seq) AND NOT EXISTS (
  SELECT 1 FROM message AS o WHERE o.chat_id = m.chat_id AND o.source_id = m.source_id
    AND (o.sort_ts, o.seq) <= (@sort_ts, @seq)
);

-- ReadPartPosition returns where a chat's message part sits in its timeline.
-- name: ReadPartPosition :one
SELECT sort_ts, seq FROM message WHERE chat_id = ? AND source_id = ? AND part = ?;

-- ReadChat is a chat read on any device: it is no longer marked unread, and its unread count is what is left unread.
-- name: ReadChat :exec
UPDATE chat SET marked_unread = 0, unread = ? WHERE id = ?;

-- ReadSendPosition returns where a send's row sits in its chat's timeline, by the rowid the send's insert returned: the
-- row has no source id until the network accepts it.
-- name: ReadSendPosition :one
SELECT sort_ts, seq FROM message WHERE rowid = ?;

-- ReadPartsTo moves a chat's parts, the user's own or those they received, up to a position in its timeline to status
-- read when their status is one of the two given.
-- name: ReadPartsTo :exec
UPDATE message SET status = @read
WHERE chat_id = @chat_id AND from_me = @from_me AND status IN (@was, @or_was) AND (sort_ts, seq) <= (@sort_ts, @seq);

-- InsertMessage writes a message part with its chat's next seq, which message_seq then records on the chat. A part
-- the chat already holds is kept as it is, and no row is returned.
-- name: InsertMessage :one
INSERT INTO message (
  chat_id, source_id, part, sort_ts, seq, sender, from_me, text, markup, reply_to, reply_to_part, media_json, status,
  command_id, quote_sender, quote_from_me, quote_text, quote_media_json, kind
)
SELECT
  c.id, @source_id, @part, @sort_ts, c.last_seq + 1, @sender, @from_me, @text, @markup, @reply_to, @reply_to_part,
  @media_json, @status, @command_id, @quote_sender, @quote_from_me, @quote_text, @quote_media_json, @kind
FROM chat AS c WHERE c.id = @chat_id
ON CONFLICT (chat_id, source_id, part) DO NOTHING
RETURNING rowid;

-- EditPart replaces a message part's content and its kind, as its sender edited it.
-- name: EditPart :exec
UPDATE message SET kind = @kind, text = @text, markup = @markup, media_json = @media_json, edited_ts = @edited_ts
WHERE chat_id = @chat_id AND source_id = @source_id AND part = @part;

-- RewritePart replaces a message part's content the sender did not edit: the network re-sent it, as it does a message
-- it decrypted late, or a placeholder notice once its media arrives, which then takes the kind of what it holds. The
-- part keeps the time of its sender's last edit, if any.
-- name: RewritePart :exec
UPDATE message SET kind = @kind, text = @text, markup = @markup, media_json = @media_json
WHERE chat_id = @chat_id AND source_id = @source_id AND part = @part;

-- MarkPartDeleted marks a message part deleted for everyone: its row stays as the placeholder, without its content,
-- the message it replied to, or its copy of that message. DeleteMessagePart is the one that takes the row.
-- name: MarkPartDeleted :exec
UPDATE message SET deleted = 1, text = '', markup = '', media_json = '', reply_to = '', reply_to_part = NULL,
  quote_sender = '', quote_from_me = 0, quote_text = '', quote_media_json = ''
WHERE chat_id = ? AND source_id = ? AND part = ?;

-- DeleteMessagePart leaves no placeholder when a message is deleted for me or disappears.
-- name: DeleteMessagePart :exec
DELETE FROM message WHERE chat_id = ? AND source_id = ? AND part = ?;

-- MarkPartOpened retains only the media kind and view limit needed for the opened placeholder.
-- name: MarkPartOpened :exec
UPDATE message SET text = '', markup = '', media_json = CASE WHEN media_json <> '' THEN json_object(
  'msgtype', json_extract(media_json, '$.msgtype'),
  'com.beeper.view_limited', json_extract(media_json, '$."com.beeper.view_limited"')
) ELSE '' END
WHERE chat_id = ? AND source_id = ? AND part = ?;

-- ForgetCopiesOf clears every reply's copy of a removed message. It reads the chat's rows by message_timeline's
-- chat_id, which a removal affords.
-- name: ForgetCopiesOf :exec
UPDATE message SET quote_sender = '', quote_from_me = 0, quote_text = '', quote_media_json = ''
WHERE chat_id = @chat_id AND reply_to = @reply_to;

-- HoldsMessage reports whether a chat holds a part of a message.
-- name: HoldsMessage :one
SELECT EXISTS (SELECT 1 FROM message WHERE chat_id = ? AND source_id = ?);

-- ListMessageParts returns the parts a chat holds of a message.
-- name: ListMessageParts :many
SELECT part FROM message WHERE chat_id = ? AND source_id = ? ORDER BY part;

-- HoldsDeleted reports whether a chat holds a message deleted for everyone: a part of it is a tombstone.
-- name: HoldsDeleted :one
SELECT EXISTS (SELECT 1 FROM message WHERE chat_id = ? AND source_id = ? AND deleted);

-- ReadPartContent returns a message part's content, and whether it was deleted for everyone.
-- name: ReadPartContent :one
SELECT text, markup, media_json, deleted FROM message WHERE chat_id = ? AND source_id = ? AND part = ?;

-- SetPartStatus moves a message part to status when its status is was: a status only moves forward.
-- name: SetPartStatus :exec
UPDATE message SET status = @status WHERE chat_id = @chat_id AND source_id = @source_id AND part = @part AND status = @was;

-- UpsertReaction writes a sender's reaction, which replaces theirs with the same emoji id.
-- name: UpsertReaction :exec
INSERT INTO reaction (chat_id, source_id, sender, emoji_id, emoji, ts, from_me) VALUES (?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (chat_id, source_id, sender, emoji_id) DO UPDATE SET emoji = excluded.emoji, ts = excluded.ts,
  from_me = excluded.from_me;

-- FindOwnReaction returns the user's reaction with an emoji to a message, the one they take back.
-- name: FindOwnReaction :one
SELECT * FROM reaction WHERE chat_id = ? AND source_id = ? AND emoji = ? AND from_me LIMIT 1;

-- name: DeleteReaction :exec
DELETE FROM reaction WHERE chat_id = ? AND source_id = ? AND sender = ? AND emoji_id = ?;

-- Reactions belong to the source message. A partial redaction from an edit leaves the message in place. An opened
-- view-once part also stays in place, but the user can no longer interact with its media.
-- name: DeleteMessageReactions :exec
DELETE FROM reaction WHERE reaction.chat_id = @chat_id AND reaction.source_id = @source_id
  AND (CAST(@opened AS BOOLEAN) OR NOT EXISTS (
    SELECT 1 FROM message AS m WHERE m.chat_id = @chat_id AND m.source_id = @source_id AND NOT m.deleted
  ));

-- UpsertReceipt moves a reader's receipt of a kind on to a message, unless the receipt it holds is newer.
-- name: UpsertReceipt :exec
INSERT INTO receipt (chat_id, reader, kind, source_id, ts) VALUES (?, ?, ?, ?, ?)
ON CONFLICT (chat_id, reader, kind) DO UPDATE SET source_id = excluded.source_id, ts = excluded.ts
WHERE excluded.ts >= receipt.ts;

-- ListChatReceipts returns a chat's receipts, by reader and kind.
-- name: ListChatReceipts :many
SELECT * FROM receipt WHERE chat_id = ? ORDER BY reader, kind;

-- FindSendByCommandID returns the row of the send from this device whose outbox command is command_id.
-- name: FindSendByCommandID :one
SELECT m.rowid, m.chat_id FROM outbox AS o JOIN message AS m ON m.rowid = o.message_rowid
WHERE o.command_id = @command_id;

-- MarkPartSent marks a send from this device that the network took: its row takes the network's ids and moves to
-- sent.
-- name: MarkPartSent :exec
UPDATE message SET source_id = @source_id, part = @part, status = @sent
WHERE rowid = @rowid AND chat_id = @chat_id AND status IN (@pending, @waiting);

-- FailPart is a send from this device that the network refused.
-- name: FailPart :exec
UPDATE message SET status = @status, failure = @failure
WHERE rowid = @rowid AND chat_id = @chat_id AND status IN (@pending, @waiting);

-- ClaimSend is the outbox's claim on a send from this device, written with its row, before its dispatch: its command,
-- under the row's command id and in the row's status, with no hand-over begun.
-- name: ClaimSend :exec
INSERT INTO outbox (command_id, chat_id, message_rowid, kind, state)
VALUES (@command_id, @chat_id, @message_rowid, @kind, @state);

-- SendMedia is the media of a send's row, as the outbox wrote it, or '' for none.
-- name: SendMedia :one
SELECT media_json FROM message WHERE rowid = ?;

-- UnnameSendFile takes the content URI of a send's staged file out of its row's media, as the send leaves the outbox
-- and its file is deleted; the media's kind, name and size stay.
-- name: UnnameSendFile :exec
UPDATE message SET media_json = CASE WHEN json_valid(media_json) THEN json_remove(media_json, '$.url') ELSE '' END
WHERE rowid = ? AND media_json <> '';

-- RetrySend sets a send from this device the user retries in status, pending or waiting, as the outbox claims it
-- again: one the network refused temporarily, or one whose hand-over was cut off before the network answered, under the
-- command id it was first sent under and with the staged file its media still names, if it has media. It returns the
-- send's chat and command id; any other row is left as it is, and none is returned.
-- name: RetrySend :one
UPDATE message SET status = @status, failure = ''
WHERE rowid = @rowid AND status IN (@failed, @unknown) AND command_id IS NOT NULL
  AND CASE WHEN media_json = '' THEN 1 ELSE json_extract(media_json, '$.url') IS NOT NULL END
RETURNING chat_id, CAST(command_id AS TEXT) AS command_id;

-- ReleaseSend lets a send go from the outbox: the network answered it, or bridgev2 took no action on it.
-- name: ReleaseSend :exec
DELETE FROM outbox WHERE message_rowid = CAST(@rowid AS INTEGER);

-- WaitUnstartedSends sets waiting each pending send whose hand-over never began: the network never saw it, so it goes
-- at its account's next wake rather than becoming unknown.
-- name: WaitUnstartedSends :exec
UPDATE outbox SET state = @waiting
WHERE message_rowid BETWEEN CAST(@first_row AS INTEGER) AND CAST(@last_row AS INTEGER)
  AND state = @pending AND attempts = 0;

-- MarkInterruptedSends marks the sends whose hand-over had begun when the last process died, as the app's core starts:
-- whether the network has them is unknown. A send waiting for its account to connect keeps waiting; one that has left
-- the outbox's statuses keeps its own.
-- name: MarkInterruptedSends :exec
UPDATE message SET status = @unknown
WHERE rowid IN (
    SELECT message_rowid FROM outbox
    WHERE message_rowid BETWEEN CAST(@first_row AS INTEGER) AND CAST(@last_row AS INTEGER) AND state = @pending
  ) AND status = @pending;

-- ListStagedSends returns the media of the sends that name a staged file: each in the outbox, and each the user can
-- Retry (store.ReadRetryableStatuses), which the outbox let go with its file. None of them has a network id, so the
-- read walks message_unsent alone.
-- name: ListStagedSends :many
SELECT media_json FROM message
WHERE source_id IS NULL AND media_json <> ''
  AND (status IN (@failed, @unknown) OR rowid IN (SELECT message_rowid FROM outbox));

-- ListChatStagedSends is ListStagedSends for one chat's sends, read in the chat's erase: the erase deletes their rows
-- and cascades their outbox rows, and their staged files go once it commits.
-- name: ListChatStagedSends :many
SELECT m.media_json FROM message AS m
WHERE m.chat_id = @chat_id AND m.source_id IS NULL AND m.media_json <> ''
  AND (m.status IN (@failed, @unknown) OR m.rowid IN (SELECT o.message_rowid FROM outbox AS o));

-- ReleaseInterruptedSends lets go every send of the outbox but those waiting for their account to connect, once
-- MarkInterruptedSends has marked what was being dispatched.
-- name: ReleaseInterruptedSends :exec
DELETE FROM outbox
WHERE message_rowid BETWEEN CAST(@first_row AS INTEGER) AND CAST(@last_row AS INTEGER) AND state <> @waiting;

-- WaitSend sets a send from this device waiting for its account to connect, as bridgev2 found the account not connected
-- and handed the send to no network. It stays in the outbox until the account connects.
-- name: WaitSend :exec
UPDATE outbox SET state = @waiting WHERE message_rowid = CAST(@rowid AS INTEGER) AND state = @pending;

-- ReadChatAccount returns the login of the account a chat is in, and its last bridge state (account.state).
-- name: ReadChatAccount :one
SELECT a.login_id, a.state FROM chat AS c JOIN account AS a ON a.id = c.account_id WHERE c.id = @chat_id;

-- HoldsWaitingCommand is whether a chat holds a command its worker hands over (any but a read) waiting for its account
-- to connect: a later command to the chat waits behind it.
-- name: HoldsWaitingCommand :one
SELECT EXISTS (SELECT 1 FROM outbox WHERE chat_id = @chat_id AND kind <> @read AND state = @waiting);

-- ListWaitingCommandChats gives a login's wake the chats whose waiting commands (any but a read) it resumes.
-- name: ListWaitingCommandChats :many
SELECT DISTINCT o.chat_id
FROM outbox AS o
JOIN chat AS c ON c.id = o.chat_id
JOIN account AS a ON a.id = c.account_id
WHERE a.network = @network AND a.login_id = @login_id AND o.kind <> @read AND o.state = @waiting;

-- ClaimReaction is the outbox's claim on the user's reaction to a part, or on their taking one back: a command with no
-- row of its own, its part and emoji in its event, with no hand-over begun.
-- name: ClaimReaction :exec
INSERT INTO outbox (command_id, chat_id, kind, event, state) VALUES (@command_id, @chat_id, @kind, @event, @state);

-- FindCommand returns the chat, kind and event of the outbox's command command_id.
-- name: FindCommand :one
SELECT chat_id, kind, event FROM outbox WHERE command_id = @command_id;

-- WriteCommandEvent replaces what a command keeps beyond its row: taking a reaction back names, as it is handed over,
-- the row it takes back.
-- name: WriteCommandEvent :exec
UPDATE outbox SET event = @event WHERE command_id = @command_id;

-- ReleaseCommand lets a command go from the outbox: the network answered it, or there was nothing to hand over.
-- name: ReleaseCommand :exec
DELETE FROM outbox WHERE command_id = @command_id;

-- WaitCommand sets a command waiting for its account to connect: bridgev2 handed it to no network, or its hand-over was
-- cut off and handing it over again is harmless.
-- name: WaitCommand :exec
UPDATE outbox SET state = @waiting WHERE command_id = @command_id AND state = @pending;

-- WaitInterruptedReactions sets waiting each of the user's reactions, and their takings back, that the last process
-- left on its way, as the file opens: bridgev2 answers a reaction it holds already as done, and the network keeps one
-- reaction of a sender per emoji id, so it goes again at the next wake.
-- name: WaitInterruptedReactions :exec
UPDATE outbox SET state = @waiting WHERE kind IN (@react, @unreact) AND state = @pending;

-- DeleteMessageReactionCommands lets go the user's reactions, and takings back, to a message erased on this phone, so
-- none reaches the network once the message is gone here.
-- name: DeleteMessageReactionCommands :exec
DELETE FROM outbox
WHERE chat_id = @chat_id AND kind IN (@react, @unreact) AND json_extract(event, '$.message') = CAST(@source_id AS TEXT);

-- ListTimelineReactionCommands returns a chat's reactions, and takings back, still in the outbox, in the order the user
-- made them: the message each is to, its emoji and when it was made, as core/bridge's storedReaction keeps them in the
-- command's event; with the most reactions the chat's source lets a sender put on a message (0 where it states none).
-- name: ListTimelineReactionCommands :many
SELECT o.kind, CAST(json_extract(o.event, '$.message') AS TEXT) AS message,
  CAST(json_extract(o.event, '$.emoji') AS TEXT) AS emoji, CAST(json_extract(o.event, '$.at') AS INTEGER) AS at,
  CAST(coalesce(json_extract(c.capabilities, '$.reaction_count'), 0) AS INTEGER) AS reaction_count
FROM outbox AS o JOIN chat AS c ON c.id = o.chat_id
WHERE c.key = @chat_key AND o.kind IN (@react, @unreact)
ORDER BY o.seq;

-- WriteChatRead is the user's read of a chat, as the outbox keeps it for its network: the chat's one read command,
-- named by the chat, which a newer read replaces, and which waits for its account to connect.
-- name: WriteChatRead :exec
INSERT INTO outbox (command_id, chat_id, kind, event, state)
VALUES (@command_id, @chat_id, @read, @event, @waiting)
ON CONFLICT (command_id) DO UPDATE SET event = excluded.event;

-- FindChatRead returns the event of a chat's read command: the part the chat is read up to.
-- name: FindChatRead :one
SELECT event FROM outbox WHERE chat_id = @chat_id AND kind = @read;

-- ReleaseChatRead lets a chat's read go once the network took it. A read the user made since, which replaced its
-- event, stays.
-- name: ReleaseChatRead :exec
DELETE FROM outbox WHERE chat_id = @chat_id AND kind = @read AND event = @event;

-- FindNewestReceivedPart returns the network ids of the newest message part a chat received that its network holds:
-- what the user's read of the whole chat reaches.
-- name: FindNewestReceivedPart :one
SELECT source_id, part FROM message
WHERE chat_id = ? AND NOT from_me AND source_id IS NOT NULL AND NOT deleted
ORDER BY sort_ts DESC, seq DESC LIMIT 1;

-- ListWaitingReadChats gives a login's wake the chats whose read it is to hand over.
-- name: ListWaitingReadChats :many
SELECT o.chat_id
FROM outbox AS o
JOIN chat AS c ON c.id = o.chat_id
JOIN account AS a ON a.id = c.account_id
WHERE a.network = @network AND a.login_id = @login_id AND o.kind = @read;

-- FindNextChatCommand returns a chat's first command its worker hands over (any but a read), in the order they were
-- claimed: one waiting, or one pending that no hand-over has begun. A pending command whose hand-over began is the
-- network's to answer, even one whose outcome could not be written, so a worker never hands it over twice; a send the
-- user retries is claimed again, so it goes after the chat's commands already waiting, as its claim waits behind them.
-- name: FindNextChatCommand :one
SELECT command_id, kind, event, message_rowid FROM outbox
WHERE chat_id = @chat_id AND kind <> @read AND (state = @waiting OR (state = @pending AND attempts = 0))
ORDER BY seq
LIMIT 1;

-- ReadClaimedSend returns what the row of a claimed send sends.
-- name: ReadClaimedSend :one
SELECT rowid, sort_ts, text, media_json, reply_to, reply_to_part FROM message WHERE rowid = ?;

-- WaitQueuedChatCommands moves a chat's claims that no hand-over has begun to the next wake, leaving those begun to their
-- answers.
-- name: WaitQueuedChatCommands :exec
UPDATE outbox SET state = @waiting WHERE chat_id = @chat_id AND state = @pending AND attempts = 0;

-- BeginCommandHandOver commits its count before the hand-over starts, so recovery can tell a command the network may
-- have from one it never saw.
-- name: BeginCommandHandOver :exec
UPDATE outbox SET state = @pending, attempts = attempts + 1
WHERE command_id = @command_id AND state IN (@pending, @waiting);

-- FindAccount returns the account bridgev2 names by its network and id.
-- name: FindAccount :one
SELECT * FROM account WHERE network = ? AND login_id = ?;

-- ReadChatCapabilities returns the room features, as JSON, that the source last stated for a chat.
-- name: ReadChatCapabilities :one
SELECT capabilities FROM chat WHERE id = ?;

-- LoadChat returns a chat's row, by its key.
-- name: LoadChat :one
SELECT * FROM chat WHERE key = ?;

-- ListChatParts returns a chat's message parts, oldest first.
-- name: ListChatParts :many
SELECT * FROM message WHERE chat_id = ? ORDER BY sort_ts, seq;

-- ListChatReactions returns a chat's reactions, by message, sender and emoji.
-- name: ListChatReactions :many
SELECT * FROM reaction WHERE chat_id = ? ORDER BY source_id, sender, emoji;

-- ListDraft returns the draft of the chat keyed key, as its composer draws it: one row while the chat exists, empty
-- with revision 0 while it has no draft, and none once it is gone.
-- name: ListDraft :many
SELECT c.key, coalesce(d.text, '') AS text, coalesce(d.reply_to, '') AS reply_to, coalesce(d.revision, 0) AS revision
FROM chat AS c
LEFT JOIN draft AS d ON d.chat_id = c.id
WHERE c.key = @key;

-- UpsertDraft writes a chat's draft unless the one stored has a revision at or above the write's, and returns the rows
-- it wrote: none for a stale write. With no draft stored, any revision is taken.
-- name: UpsertDraft :execrows
INSERT INTO draft (chat_id, text, reply_to, revision, saved_ts)
VALUES (@chat_id, @text, @reply_to, @revision, @saved_ts)
ON CONFLICT (chat_id) DO UPDATE SET text = excluded.text, reply_to = excluded.reply_to, revision = excluded.revision,
  saved_ts = excluded.saved_ts
WHERE excluded.revision > draft.revision;

-- name: DeleteDraft :exec
DELETE FROM draft WHERE chat_id = ?;

-- ReadMessagePart returns the chat, network message and part of the row rowid, and whether it was deleted for everyone:
-- what the user's tap on a timeline row names. A send the network has not accepted has no source id.
-- name: ReadMessagePart :one
SELECT chat_id, source_id, part, deleted FROM message WHERE rowid = ?;

-- name: SetMessageStatus :exec
UPDATE message SET status = ? WHERE rowid = ?;

-- name: EditMessage :exec
UPDATE message SET text = ?, markup = ?, edited_ts = ? WHERE rowid = ?;

-- name: DeleteMessage :exec
DELETE FROM message WHERE rowid = ?;

-- DeleteUnsentMessage deletes the row of a send from this device that the outbox no longer holds, by its rowid: one
-- the network failed or the process died sending, which has no source id to name it by. A send still pending or
-- waiting is left as it is, and no row is affected.
-- name: DeleteUnsentMessage :execrows
DELETE FROM message WHERE rowid = @rowid AND status NOT IN (@pending, @waiting);

-- ReadTimelinePosition returns where a row sits in its chat's timeline.
-- name: ReadTimelinePosition :one
SELECT m.sort_ts, m.seq FROM message AS m JOIN chat AS c ON c.id = m.chat_id
WHERE c.key = @chat_key AND m.rowid = @rowid;

-- name: ListTimelineAtOrBefore :many
SELECT m.rowid, m.sort_ts, m.seq, m.sender, m.from_me, m.text, m.media_json, m.deleted, m.reply_to, m.reply_to_part,
  m.status, m.source_id, m.edited_ts, m.quote_sender, m.quote_from_me, m.quote_text, m.quote_media_json, m.kind,
  coalesce(p.display_name, '') AS sender_name, coalesce(qp.display_name, '') AS quote_sender_name
FROM chat AS c
JOIN account AS a ON a.id = c.account_id
JOIN message AS m ON m.chat_id = c.id
LEFT JOIN person AS p ON p.network = a.network AND p.id = m.sender
LEFT JOIN person AS qp ON qp.network = a.network AND qp.id = m.quote_sender
WHERE c.key = @chat_key AND (m.sort_ts, m.seq) <= (@sort_ts, @seq)
ORDER BY m.sort_ts DESC, m.seq DESC
LIMIT @limit;

-- name: ListTimelineAfter :many
SELECT m.rowid, m.sort_ts, m.seq, m.sender, m.from_me, m.text, m.media_json, m.deleted, m.reply_to, m.reply_to_part,
  m.status, m.source_id, m.edited_ts, m.quote_sender, m.quote_from_me, m.quote_text, m.quote_media_json, m.kind,
  coalesce(p.display_name, '') AS sender_name, coalesce(qp.display_name, '') AS quote_sender_name
FROM chat AS c
JOIN account AS a ON a.id = c.account_id
JOIN message AS m ON m.chat_id = c.id
LEFT JOIN person AS p ON p.network = a.network AND p.id = m.sender
LEFT JOIN person AS qp ON qp.network = a.network AND qp.id = m.quote_sender
WHERE c.key = @chat_key AND (m.sort_ts, m.seq) > (@sort_ts, @seq)
ORDER BY m.sort_ts, m.seq
LIMIT @limit;

-- ListQuotedParts returns the parts a reply to each of ids, a JSON array of network ids, may quote in a chat, with
-- the name of their sender: every part of each id's message, deleted or not, by id and then part, so an id's first
-- part, as bridgev2's GetFirstPartByID finds it, comes first. An id whose message the chat lacks has no row.
-- name: ListQuotedParts :many
SELECT m.source_id, m.part, m.from_me, m.text, m.media_json, m.deleted, m.kind,
  coalesce(p.display_name, '') AS sender_name
FROM message AS m
JOIN chat AS c ON c.id = m.chat_id
JOIN account AS a ON a.id = c.account_id
LEFT JOIN person AS p ON p.network = a.network AND p.id = m.sender
WHERE c.key = @chat_key AND m.source_id IN (SELECT j.value FROM json_each(CAST(@ids AS TEXT)) AS j)
ORDER BY m.source_id, m.part;

-- The apps keep only the first count.reactionsShown reactions, so the most used and then earliest take priority.
-- name: ListTimelineReactions :many
SELECT r.source_id, r.emoji, count(*) AS count, CAST(max(r.from_me) AS BOOLEAN) AS mine,
  CAST(min(r.ts) AS INTEGER) AS first_ts
FROM reaction AS r
WHERE r.chat_id = (SELECT c.id FROM chat AS c WHERE c.key = @chat_key)
  AND r.source_id IN (SELECT j.value FROM json_each(CAST(@ids AS TEXT)) AS j)
GROUP BY r.source_id, r.emoji
ORDER BY r.source_id, count DESC, first_ts, r.emoji;

-- ListInbox returns the chat list, as InboxService.ObserveInbox orders it: the pinned chats first, by their rank, then
-- the rest by last activity, each with its account and its newest message part, if it has one. A chat is direct when
-- its kind is direct_kind (bridgev2's RoomTypeDM). The list holds the archived chats or the rest, as archived says.
-- A chat of space_kind (bridgev2's RoomTypeSpace, a WhatsApp community) holds chats and is no chat of the list. A chat
-- without a message has has_message clear, and its message columns are their types' zero, its status no_status and
-- its kind message_kind.
-- A chat with a draft that holds text carries it in draft, and its activity_ts is the later of its sort_ts and the
-- draft's save time, so the unpinned chats sit by it and clearing the draft puts the chat back; nothing is written to
-- the chat. A draft that holds only a reply (no text) is no draft here.
-- name: ListInbox :many
SELECT c.key, c.kind = @direct_kind AS direct, c.title, c.avatar, c.pinned_rank IS NOT NULL AS pinned, c.archived,
  c.muted_until, c.unread, c.marked_unread, CAST(max(c.sort_ts, coalesce(d.saved_ts, 0)) AS INTEGER) AS activity_ts,
  coalesce(d.text, '') AS draft, a.network, a.login_id, m.rowid IS NOT NULL AS has_message,
  coalesce(m.from_me, 0) AS from_me, coalesce(m.text, '') AS text, coalesce(m.media_json, '') AS media_json,
  coalesce(m.status, CAST(@no_status AS TEXT)) AS status, coalesce(m.deleted, 0) AS deleted,
  coalesce(m.kind, CAST(@message_kind AS TEXT)) AS kind, coalesce(p.display_name, '') AS sender_name
FROM chat AS c
JOIN account AS a ON a.id = c.account_id
LEFT JOIN draft AS d ON d.chat_id = c.id AND d.text <> ''
LEFT JOIN message AS m ON m.rowid = (
  SELECT n.rowid FROM message AS n WHERE n.chat_id = c.id ORDER BY n.sort_ts DESC, n.seq DESC LIMIT 1
)
LEFT JOIN person AS p ON p.network = a.network AND p.id = m.sender
WHERE c.kind <> @space_kind AND c.archived = @archived
  AND (NOT CAST(@in_space AS BOOLEAN) OR c.key IN (SELECT j.value FROM json_each(CAST(@space_keys AS TEXT)) AS j))
ORDER BY c.pinned_rank IS NULL, c.pinned_rank, activity_ts DESC, c.id DESC
LIMIT @limit;

-- CountArchive returns how many chats the archive holds and how many of them have something unread: messages, or the
-- user's own mark. It counts the chats ListInbox lists for the archive, and so no chat of space_kind.
-- name: CountArchive :one
SELECT count(*) AS chats, CAST(coalesce(sum(c.unread > 0 OR c.marked_unread), 0) AS INTEGER) AS unread_chats
FROM chat AS c
WHERE c.kind <> @space_kind AND c.archived;

-- CountSpace returns how many chats one Space's list holds and how many of them have something unread, by CountArchive's
-- rule: the chats ListInbox lists for the main list that the JSON array space_keys names.
-- name: CountSpace :one
SELECT count(*) AS chats, CAST(coalesce(sum(c.unread > 0 OR c.marked_unread), 0) AS INTEGER) AS unread_chats
FROM chat AS c
WHERE c.kind <> @space_kind AND NOT c.archived
  AND c.key IN (SELECT j.value FROM json_each(CAST(@space_keys AS TEXT)) AS j);

-- ListChatBar returns the chat keyed key, with its account, as its conversation's bar draws it: one row while it
-- exists, and none once it is gone. Its history is the chat's history row and the messages it holds (chat.messages).
-- name: ListChatBar :many
SELECT c.id, c.key, c.kind = @direct_kind AS direct, c.title, c.avatar, c.muted_until, a.network, a.login_id, h.sync,
  h.pending, h.complete, c.messages AS loaded, c.capabilities, c.membership, c.message_level, c.own_level
FROM chat AS c
JOIN account AS a ON a.id = c.account_id
JOIN history AS h ON h.chat_id = c.id
WHERE c.key = @key;

-- SetHistorySync is how the chat syncs its history from now on: full sync or the default.
-- name: SetHistorySync :exec
UPDATE history SET sync = @sync WHERE chat_id = @chat_id;

-- SetHistoryProgress is what the chat's network last said of its history: the messages it has handed over that the
-- chat does not hold yet, and whether it holds no older ones.
-- name: SetHistoryProgress :exec
UPDATE history SET pending = @pending, complete = @complete WHERE chat_id = @chat_id;

-- ReadHistory returns what the Matrix side needs to ask a chat's network of its history: the chat's account, its sync,
-- whether its network has said it holds no more, and when its oldest message the network gave was sent (0 for none).
-- name: ReadHistory :one
SELECT a.login_id, h.sync, h.complete,
  CAST(coalesce((SELECT min(m.sort_ts) FROM message AS m WHERE m.chat_id = c.id AND m.source_id IS NOT NULL), 0)
    AS INTEGER) AS oldest
FROM chat AS c
JOIN account AS a ON a.id = c.account_id
JOIN history AS h ON h.chat_id = c.id
WHERE c.id = @chat_id;

-- ListFullSyncs returns the chats in full sync that have not reached their start.
-- name: ListFullSyncs :many
SELECT chat_id FROM history WHERE sync = @full AND NOT complete ORDER BY chat_id;

-- name: SearchRebuildRows :many
SELECT rowid FROM message WHERE rowid > @cursor AND rowid <= @high_water ORDER BY rowid LIMIT @batch_size;

-- DeleteSearchPostings and InsertSearchPostings move a range of rows from one format's index to the next. They read
-- the rows message_fts holds, as its triggers index them: those of text, of the kinds people write (written and
-- or_written).
-- name: DeleteSearchPostings :exec
INSERT INTO message_fts (message_fts, rowid, text)
SELECT 'delete', rowid, searchtext_index_as(CAST(@format AS INTEGER), text) FROM message
WHERE rowid > @cursor AND rowid <= @through AND text <> ''
  AND kind IN (@written, @or_written);

-- name: InsertSearchPostings :exec
INSERT INTO message_fts (rowid, text)
SELECT rowid, searchtext_index_as(CAST(@format AS INTEGER), text) FROM message
WHERE rowid > @cursor AND rowid <= @through AND text <> ''
  AND kind IN (@written, @or_written);

-- SearchMessages matches each row against the plan for the format that indexed it. The state row is the outer
-- loop of each CROSS JOIN, so an empty MATCH expression never opens the FTS5 cursor. Confirm values are JSON arrays.
-- name: SearchMessages :many
SELECT rowid FROM (
  SELECT m.rowid, m.sort_ts, m.seq FROM search_rebuild AS r
  CROSS JOIN message_fts JOIN message AS m ON m.rowid = message_fts.rowid
  WHERE r.id = 1 AND r.cursor < r.high_water AND CAST(@source_match AS TEXT) <> ''
    AND message_fts.rowid > r.cursor AND message_fts.rowid <= r.high_water
    AND message_fts.text MATCH CAST(@source_match AS TEXT)
    AND NOT EXISTS (SELECT 1 FROM json_each(CAST(@source_confirm AS TEXT)) AS c WHERE instr(m.text, c.value) = 0)
  UNION ALL
  SELECT m.rowid, m.sort_ts, m.seq FROM search_rebuild AS r
  CROSS JOIN message_fts JOIN message AS m ON m.rowid = message_fts.rowid
  WHERE r.id = 1 AND CAST(@target_match AS TEXT) <> ''
    AND (message_fts.rowid <= r.cursor OR message_fts.rowid > r.high_water)
    AND message_fts.text MATCH CAST(@target_match AS TEXT)
    AND NOT EXISTS (SELECT 1 FROM json_each(CAST(@target_confirm AS TEXT)) AS c WHERE instr(m.text, c.value) = 0)
)
ORDER BY sort_ts DESC, seq DESC, rowid ASC
LIMIT @limit;

-- ListPlannedChats returns each chat of keys, a JSON array of the chat keys the server takes memory windows of
-- (core/sync), the most recently active first, with where its plan stands: live_from and planned_seq are NULL before
-- its first plan, and refused_etag is NULL unless the server refused the chat.
-- name: ListPlannedChats :many
SELECT c.id, c.key, c.last_seq, p.live_from, p.planned_seq, p.refused_etag
FROM chat AS c LEFT JOIN plan AS p ON p.chat_id = c.id
WHERE c.key IN (SELECT value FROM json_each(CAST(@keys AS TEXT)))
ORDER BY c.sort_ts DESC, c.id;

-- name: StartPlan :exec
INSERT INTO plan (chat_id, live_from) VALUES (?, ?);

-- name: SetPlanned :exec
UPDATE plan SET planned_seq = @planned_seq WHERE chat_id = @chat_id;

-- ListMessagesToPlan returns a chat's rows written after seq after, in the order they were written: what the planner
-- has not read yet.
-- name: ListMessagesToPlan :many
SELECT * FROM message WHERE chat_id = @chat_id AND seq > @after ORDER BY seq LIMIT @limit;

-- InsertUpload queues a window, due at once. A window of the same messages queued already stays as it is.
-- name: InsertUpload :exec
INSERT INTO upload (window_key, chat_id, kind, rowids, first_ts, next_at) VALUES (?, ?, ?, ?, ?, ?)
ON CONFLICT (window_key) DO NOTHING;

-- ListDueUploads returns the windows of the chats of keys, a JSON array of chat keys, due by now: those of the kind
-- live before the rest, then the most recently active chat first, then a chat's live windows oldest first and the rest
-- newest first. sqlc binds no parameter in ORDER BY, so the order reads live_first from the result.
-- name: ListDueUploads :many
SELECT u.id, u.window_key, u.chat_id, u.kind, u.rowids, u.failures, c.key AS chat_key,
  u.kind = sqlc.arg(live) AS live_first
FROM upload AS u
JOIN chat AS c ON c.id = u.chat_id
WHERE u.next_at <= @now AND c.key IN (SELECT value FROM json_each(CAST(@keys AS TEXT)))
ORDER BY live_first DESC, c.sort_ts DESC, c.id, CASE WHEN live_first THEN u.first_ts ELSE -u.first_ts END
LIMIT @limit;

-- FindNextUpload returns when the next window of the chats of keys, a JSON array of chat keys, is due, or 0 when none
-- waits.
-- name: FindNextUpload :one
SELECT CAST(coalesce(min(u.next_at), 0) AS INTEGER) FROM upload AS u JOIN chat AS c ON c.id = u.chat_id
WHERE c.key IN (SELECT value FROM json_each(CAST(@keys AS TEXT)));

-- ListMessagesByRowid returns the rows of rowids, a JSON array, that are of the chat chat_id, in no order.
-- name: ListMessagesByRowid :many
SELECT * FROM message WHERE rowid IN (SELECT value FROM json_each(CAST(@rowids AS TEXT))) AND chat_id = @chat_id;

-- ListMessagesBefore returns a chat's rows a server could cite before a timeline position, newest first: a window's
-- context. A memory cites only what people wrote, rows of the kind written or or_written.
-- name: ListMessagesBefore :many
SELECT * FROM message
WHERE chat_id = @chat_id AND (sort_ts, seq) < (@sort_ts, @seq) AND source_id IS NOT NULL AND NOT deleted
  AND kind IN (@written, @or_written)
ORDER BY sort_ts DESC, seq DESC
LIMIT @limit;

-- ListMessagesByID returns a chat's rows of the network ids ids, a JSON array, in timeline order: the messages a window
-- quotes, of the kind written or or_written.
-- name: ListMessagesByID :many
SELECT * FROM message
WHERE chat_id = @chat_id AND source_id IN (SELECT value FROM json_each(CAST(@ids AS TEXT))) AND NOT deleted
  AND kind IN (@written, @or_written)
ORDER BY sort_ts, seq;

-- ListMessageReplies returns a chat's rows after the one at (sort_ts, seq) that reply to the message of network id
-- reply_to, of the kind written or or_written, the first limit of them in timeline order: the replies that quote it.
-- name: ListMessageReplies :many
SELECT * FROM message
WHERE chat_id = @chat_id AND (sort_ts, seq) > (@sort_ts, @seq) AND reply_to = @reply_to AND source_id IS NOT NULL
  AND NOT deleted AND kind IN (@written, @or_written)
ORDER BY sort_ts, seq
LIMIT @limit;

-- ListSelfSenders returns the distinct non-empty sender ids bridgev2 marked as the owner's in a chat.
-- name: ListSelfSenders :many
SELECT DISTINCT sender FROM message WHERE chat_id = @chat_id AND from_me AND sender <> '' ORDER BY sender;

-- FindOwnSender returns the user's id on the network in a chat, as a send from this device takes it: the sender of the
-- latest part bridgev2 marked as the user's, from any device, which follows the network's choice of the user's ids
-- there (WhatsApp's phone number or LID). A chat with none has no row.
-- name: FindOwnSender :one
SELECT sender FROM message WHERE chat_id = @chat_id AND from_me AND sender <> '' ORDER BY sort_ts DESC, seq DESC
LIMIT 1;

-- ListSenderNames returns the name the app shows for each sender of ids, a JSON array, on a chat's network, by id.
-- name: ListSenderNames :many
SELECT p.id, p.display_name FROM person AS p
JOIN account AS a ON a.network = p.network
JOIN chat AS c ON c.account_id = a.id
WHERE c.id = @chat_id AND p.id IN (SELECT value FROM json_each(CAST(@ids AS TEXT)))
ORDER BY p.id;

-- AcknowledgeUpload forgets a window the server has a receipt for, or one with nothing left to cite.
-- name: AcknowledgeUpload :exec
DELETE FROM upload WHERE id = ?;

-- UploadPending records when to upload a window again as a time the server named, under the key it was uploaded with:
-- it accepted the window with no receipt yet, asked for it later, or serves no uploads yet (Unimplemented), for which
-- the core waits its longest backoff.
-- name: UploadPending :exec
UPDATE upload SET window_key = @window_key, next_at = @next_at, failures = 0 WHERE id = @id;

-- RetryFailedUploads makes each window a failed upload holds back due by now, as when the device is back online. A
-- window the server named a time for keeps it.
-- name: RetryFailedUploads :exec
UPDATE upload SET next_at = @now WHERE failures > 0 AND next_at > @now;

-- RefuseChat holds a chat the server refused a window of as in no active Space, under the ETag of the state that
-- listed it: it plans nothing until another state lists it, then from its first row. ForgetUploads forgets its windows.
-- name: RefuseChat :exec
UPDATE plan SET planned_seq = 0, refused_etag = CAST(@etag AS TEXT) WHERE chat_id = @chat_id;

-- ForgetUploads forgets every window of a chat, unsent.
-- name: ForgetUploads :exec
DELETE FROM upload WHERE chat_id = ?;

-- ForgetEveryUpload and ForgetEveryPlan forget every window, unsent, and every chat's plan, those of a user who signed
-- out: a chat the next user's state lists plans afresh, from its first row.
-- name: ForgetEveryUpload :exec
DELETE FROM upload;

-- name: ForgetEveryPlan :exec
DELETE FROM plan;

-- ForgetPlan forgets where a chat's plan stands, so it plans afresh, from its first row: a chat the server refused,
-- once another state lists it.
-- name: ForgetPlan :exec
DELETE FROM plan WHERE chat_id = ?;

-- ForgetUnassignedUploads and ForgetUnassignedPlans forget the windows, unsent, and the plan of each chat but those of
-- keys, a JSON array of chat keys: those the server's state no longer assigns to an active Space of the user's. A chat
-- assigned again plans afresh, from its first row.
-- name: ForgetUnassignedUploads :exec
DELETE FROM upload WHERE chat_id IN (
  SELECT id FROM chat WHERE key NOT IN (SELECT value FROM json_each(CAST(@keys AS TEXT)))
);

-- name: ForgetUnassignedPlans :exec
DELETE FROM plan WHERE chat_id IN (
  SELECT id FROM chat WHERE key NOT IN (SELECT value FROM json_each(CAST(@keys AS TEXT)))
);

-- ListChatKeys returns the key of every chat: those a Space with Select All on assigns.
-- name: ListChatKeys :many
SELECT key FROM chat ORDER BY id;

-- ReadServerState returns the server's state as the device last read it, and its ETag: no row before the first read.
-- name: ReadServerState :many
SELECT etag, state FROM server_state;

-- name: SetServerState :exec
INSERT INTO server_state (id, etag, state) VALUES (1, @etag, @state)
ON CONFLICT (id) DO UPDATE SET etag = excluded.etag, state = excluded.state;

-- name: ForgetServerState :exec
DELETE FROM server_state;

-- UploadFailed records an upload that failed, and when to try again.
-- name: UploadFailed :exec
UPDATE upload SET window_key = @window_key, next_at = @next_at, failures = failures + 1 WHERE id = @id;

-- MarkMessageDue marks a part written live as due to notify when it is a message, of the message kind, that the account
-- received, and the first part of it the chat holds: a message notifies once, whatever its parts.
-- name: MarkMessageDue :exec
INSERT INTO notify_due (chat_id, message_rowid)
SELECT m.chat_id, m.rowid FROM message AS m
WHERE m.rowid = @rowid AND NOT m.from_me AND m.kind = @kind AND NOT EXISTS (
  SELECT 1 FROM message AS o WHERE o.chat_id = m.chat_id AND o.source_id = m.source_id AND o.rowid <> m.rowid
);

-- MarkReactionDue marks a reaction written live as due to notify when a contact reacted to one of the account's own
-- messages, and names the message's first part. A sender's new reaction in place of theirs is due again, even after a
-- pass claimed the old one.
-- name: MarkReactionDue :exec
INSERT INTO notify_due (chat_id, message_rowid, reaction_rowid)
SELECT r.chat_id, m.rowid, r.rowid FROM reaction AS r
JOIN message AS m ON m.chat_id = r.chat_id AND m.source_id = r.source_id AND m.from_me
WHERE r.chat_id = @chat_id AND r.source_id = @source_id AND r.sender = @sender AND r.emoji_id = @emoji_id
  AND NOT r.from_me
ORDER BY m.seq LIMIT 1
ON CONFLICT (reaction_rowid) DO UPDATE SET claimed_at = NULL;

-- ClearNotifyDueTo deletes what a chat may notify up to a position in its timeline, which a read on any device
-- reached: its messages there, and the reactions to them.
-- name: ClearNotifyDueTo :exec
DELETE FROM notify_due WHERE notify_due.chat_id = @chat_id AND EXISTS (
  SELECT 1 FROM message AS m WHERE m.rowid = notify_due.message_rowid AND (m.sort_ts, m.seq) <= (@sort_ts, @seq)
);

-- ClearChatNotifyDue deletes all a chat may notify, which a read of the whole chat reached.
-- name: ClearChatNotifyDue :exec
DELETE FROM notify_due WHERE chat_id = ?;

-- ClaimNotifyDue stamps the rows a notify pass takes at now: those no pass holds, and those a pass claimed before stale
-- and never deleted, as one killed before its delete leaves them.
-- name: ClaimNotifyDue :many
UPDATE notify_due SET claimed_at = CAST(@now AS INTEGER)
WHERE claimed_at IS NULL OR claimed_at < CAST(@stale AS INTEGER) RETURNING *;

-- DeleteClaimedNotifyDue deletes the rows a pass claimed at a time, once it posted them. A row due again since, or
-- claimed again by a later pass, stays.
-- name: DeleteClaimedNotifyDue :exec
DELETE FROM notify_due WHERE claimed_at = CAST(@claimed_at AS INTEGER);

-- KeepReplyFlag keeps the server's flag that a message of a chat needs a reply. A flag held already stays as it is.
-- name: KeepReplyFlag :exec
INSERT INTO reply_flag (chat_id, message_id) VALUES (@chat_id, @message_id) ON CONFLICT DO NOTHING;

-- KeepReplyOptions keeps a Space's options for a message, in place of any it held.
-- name: KeepReplyOptions :exec
INSERT INTO reply_options (chat_id, message_id, space_id, options)
VALUES (@chat_id, @message_id, @space_id, @options)
ON CONFLICT (chat_id, message_id, space_id) DO UPDATE SET options = excluded.options;

-- DropReplyOptions drops a Space's options for one message of a chat, and counts what it dropped.
-- name: DropReplyOptions :execrows
DELETE FROM reply_options WHERE chat_id = @chat_id AND message_id = @message_id AND space_id = @space_id;

-- HoldsReplyOptions reports whether any Space holds options for a message of a chat: a write that changes the message,
-- and so drops them by its trigger, reads it first to know it must erase.
-- name: HoldsReplyOptions :one
SELECT EXISTS (SELECT 1 FROM reply_options WHERE chat_id = @chat_id AND message_id = @message_id);

-- ReadReplyOptions reads a Space's options for one message of a chat.
-- name: ReadReplyOptions :one
SELECT options FROM reply_options WHERE chat_id = @chat_id AND message_id = @message_id AND space_id = @space_id;

-- ListReplyOptionHolders lists each chat, by id and key, and Space that options are held for, each pair once.
-- name: ListReplyOptionHolders :many
SELECT DISTINCT r.chat_id, c.key AS chat_key, r.space_id
FROM reply_options AS r JOIN chat AS c ON c.id = r.chat_id
ORDER BY r.chat_id, r.space_id;

-- DropChatReplyOptions drops every option a Space has for a chat's messages.
-- name: DropChatReplyOptions :exec
DELETE FROM reply_options WHERE chat_id = @chat_id AND space_id = @space_id;

-- ListReplyMisses lists which of a chat's messages ids, a JSON array, a Space has no options for though they need a
-- reply: each flagged, holding neither the Space's options nor its none mark, and with no reply of the user's.
-- name: ListReplyMisses :many
SELECT f.message_id FROM reply_flag AS f
WHERE f.chat_id = @chat_id AND f.message_id IN (SELECT value FROM json_each(CAST(@ids AS TEXT)))
  AND NOT EXISTS (
    SELECT 1 FROM reply_options AS o
    WHERE o.chat_id = f.chat_id AND o.message_id = f.message_id AND o.space_id = @space_id
  ) AND NOT EXISTS (
    SELECT 1 FROM reply_none AS n
    WHERE n.chat_id = f.chat_id AND n.message_id = f.message_id AND n.space_id = @space_id
  ) AND NOT EXISTS (
    SELECT 1 FROM message AS r WHERE r.chat_id = f.chat_id AND r.from_me AND r.reply_to = f.message_id
  );

-- HoldsReplyFlags reports whether the server flagged any message of a chat as needing a reply: a timeline window's
-- first read of its suggestions, and its only one in a chat with none.
-- name: HoldsReplyFlags :one
SELECT EXISTS (SELECT 1 FROM reply_flag WHERE chat_id = (SELECT id FROM chat WHERE key = @chat_key));

-- ListWindowReplyFlags lists which of a chat's messages ids, a JSON array, the server flagged as needing a reply, with
-- the chat's id.
-- name: ListWindowReplyFlags :many
SELECT f.chat_id, f.message_id FROM reply_flag AS f
WHERE f.chat_id = (SELECT id FROM chat WHERE key = @chat_key)
  AND f.message_id IN (SELECT value FROM json_each(CAST(@ids AS TEXT)));

-- ListWindowReplyOptions lists the options every Space holds for a chat's messages ids, a JSON array.
-- name: ListWindowReplyOptions :many
SELECT message_id, space_id, options FROM reply_options
WHERE chat_id = @chat_id AND message_id IN (SELECT value FROM json_each(CAST(@ids AS TEXT)));

-- ReadReplyTargetSource reads the network id of the message a chat's timeline row stands for, by the row's rowid, when
-- a reply could answer it, as isReplyTarget decides for a timeline's rows: someone else's, with a network id, not
-- deleted, and of the written kinds (written, or_written); and only once the server flagged it as needing a reply,
-- since it refuses to make options for any other.
-- name: ReadReplyTargetSource :one
SELECT m.chat_id, CAST(m.source_id AS TEXT) AS source_id FROM message AS m
WHERE m.rowid = @rowid AND m.chat_id = (SELECT id FROM chat WHERE key = @chat_key) AND m.source_id IS NOT NULL
  AND NOT m.from_me AND NOT m.deleted AND m.kind IN (@written, @or_written)
  AND EXISTS (SELECT 1 FROM reply_flag AS f WHERE f.chat_id = m.chat_id AND f.message_id = m.source_id);

-- MarkReplyNone marks that a Space has no options for a message of a chat until the chat opens again.
-- name: MarkReplyNone :exec
INSERT INTO reply_none (chat_id, message_id, space_id) VALUES (@chat_id, @message_id, @space_id)
ON CONFLICT DO NOTHING;

-- ClearReplyNone takes every none mark of a chat, as it opens.
-- name: ClearReplyNone :exec
DELETE FROM reply_none WHERE chat_id = @chat_id;

-- ReadReplyTargetEdit reads when a message of a chat was last edited, over its parts not deleted: 0 for never.
-- name: ReadReplyTargetEdit :one
SELECT CAST(COALESCE(MAX(edited_ts), 0) AS INTEGER) AS edited_ts FROM message
WHERE chat_id = @chat_id AND source_id = @source_id AND NOT deleted;

-- HoldsReplyTarget reports whether a chat still holds a message as it was asked about: not deleted, for the user or
-- for everyone, last edited at edited_ts, and with no reply of the user's to it.
-- name: HoldsReplyTarget :one
SELECT EXISTS (
  SELECT 1 FROM message AS m WHERE m.chat_id = @chat_id AND m.source_id = @source_id AND NOT m.deleted
  GROUP BY m.source_id HAVING MAX(m.edited_ts) = @edited_ts
) AND NOT EXISTS (
  SELECT 1 FROM message AS r WHERE r.chat_id = @chat_id AND r.from_me AND r.reply_to = @source_id
);
