-- Which memories an edit invalidated (ME-3), apart from which a newer memory superseded (ME-2), so that a memory an edit
-- invalidated keeps the supersessions naming it, and so its Replaced by, and is never current again once they are
-- deleted.
--
-- What the files before this say of a memory, as it now stands:
-- - active is 1 while the memory is current: neither superseded nor invalidated.
-- - A delete of a message, of a memory or of a chat's memories (server/chats' forget) deletes each memory it takes
--   whole, with its citations and supersessions, never turning it inactive, and takes no lane: the file's one writer
--   orders it against a window's commit, which leaves out what it deleted. An edit invalidates, in the chat's lane.

-- 1 once an edit of a message it cites invalidated it; it then stays inactive.
ALTER TABLE memories ADD COLUMN invalidated INTEGER NOT NULL DEFAULT 0;
