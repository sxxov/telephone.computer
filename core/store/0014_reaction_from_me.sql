-- Whether the user reacted, from this device or another: what the user takes back is their own reaction, and on a
-- network that names the user by more than one id (WhatsApp's phone number and LID) the sender alone cannot say so,
-- nor can the chat's messages, which may hold none the user sent.
ALTER TABLE reaction ADD COLUMN from_me INTEGER NOT NULL DEFAULT 0;

-- A reaction already here is the user's if its sender sent a message of the chat that bridgev2 marked as the user's.
UPDATE reaction SET from_me = 1 WHERE sender IN (
  SELECT m.sender FROM message AS m WHERE m.chat_id = reaction.chat_id AND m.from_me AND m.sender <> '');
