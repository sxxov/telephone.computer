-- The rows the Matrix side (core/bridge) writes as bridgev2 gives them: a person's one name, a reaction's emoji id,
-- and receipts. The Matrix side is the first writer of person and reaction rows, and no build has run it on a file
-- before this one, so each table is made anew.

-- A person on a network: bridgev2's ghost. The network's connector composes the one name, from what the network knows
-- of the person, as the source app names them (CH-2): its configured displayname template is the one place a
-- person's name is chosen.
DROP TABLE person;

CREATE TABLE person (
  network TEXT NOT NULL,
  -- The network's user id, as bridgev2's ghost id holds it.
  id TEXT NOT NULL,
  -- The person's name, as the network's connector composes it, or '' before it has.
  name TEXT NOT NULL DEFAULT '',
  -- The phone number, in E.164, from the person's tel: identifier, where the network gives one.
  pn TEXT NOT NULL DEFAULT '',
  -- The avatar's media reference, or ''.
  avatar TEXT NOT NULL DEFAULT '',
  -- What the app calls the person: their name, else their number.
  display_name TEXT NOT NULL GENERATED ALWAYS AS (coalesce(nullif(name, ''), pn)) VIRTUAL,
  PRIMARY KEY (network, id)
) STRICT;

-- A reaction to a message: bridgev2's reaction, keyed as bridgev2 keys it, by its sender and emoji id.
DROP TABLE reaction;

CREATE TABLE reaction (
  chat_id INTEGER NOT NULL REFERENCES chat (id) ON DELETE CASCADE,
  -- The source id of the message reacted to, which may arrive after its reactions.
  source_id TEXT NOT NULL,
  -- The reacting user's id on the network.
  sender TEXT NOT NULL,
  -- The network's id for the reaction among the sender's to the message: '' where a sender has one reaction to a
  -- message, which a new reaction replaces.
  emoji_id TEXT NOT NULL,
  emoji TEXT NOT NULL,
  ts INTEGER NOT NULL,
  PRIMARY KEY (chat_id, source_id, sender, emoji_id)
) STRICT;

-- How far a person has read a chat: a read is cumulative, so a person's latest of a kind names the last message it
-- covers.
CREATE TABLE receipt (
  chat_id INTEGER NOT NULL REFERENCES chat (id) ON DELETE CASCADE,
  -- The reader's user id on the network.
  reader TEXT NOT NULL,
  -- The receipt's Matrix type, as upstream names it: event.ReceiptTypeRead, the one receipt bridgev2 gives with its
  -- time. A delivery moves the user's part to delivered instead.
  kind TEXT NOT NULL,
  -- The source id of the last message the receipt covers.
  source_id TEXT NOT NULL,
  -- When the reader read or received it.
  ts INTEGER NOT NULL,
  PRIMARY KEY (chat_id, reader, kind)
) STRICT;
