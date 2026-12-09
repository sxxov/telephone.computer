-- Who may post in a chat, as its source states it in the room: the account's membership, and the room's power levels
-- (m.room.power_levels, as JSON in mautrix's own encoding). The Matrix side answers bridgev2 the power levels as stored,
-- so a change that states only part of them (an announcement group made open again) reaches the room whole.
-- A chat from before this column states no rules, and takes sends as one whose room states none does.
ALTER TABLE chat ADD COLUMN membership TEXT NOT NULL DEFAULT 'join';
ALTER TABLE chat ADD COLUMN power_levels TEXT NOT NULL DEFAULT '{}';
-- The level a message needs in the room, and the account's own: what the power levels say of the two, kept apart so
-- that whether the account may post is one comparison, and the store names no Matrix user.
ALTER TABLE chat ADD COLUMN message_level INTEGER NOT NULL DEFAULT 0;
ALTER TABLE chat ADD COLUMN own_level INTEGER NOT NULL DEFAULT 0;
