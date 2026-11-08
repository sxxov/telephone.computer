-- Message search forgets a message's words as the message is deleted, deleted for everyone or edited. message_fts was
-- made with contentless_delete, whose delete only adds the rowid to a tombstone: the words' copy stayed in its segments
-- until a merge rewrote them. It is made anew without it, as a contentless index that the triggers delete from with
-- FTS5's 'delete' command, given the words the row was indexed with; and secure-delete, which the index keeps as its
-- own setting, removes those words from the segments at once. The given words are searchtext_index's of the row's
-- text, as the row was indexed, so a change to shared/searchtext's IndexText remakes the index in its own migration.
DROP TRIGGER message_fts_update;

DROP TRIGGER message_fts_delete;

DROP TABLE message_fts;

CREATE VIRTUAL TABLE message_fts USING fts5 (text, content = '', tokenize = 'unicode61 remove_diacritics 2');

INSERT INTO message_fts (message_fts, rank) VALUES ('secure-delete', 1);

INSERT INTO message_fts (rowid, text) SELECT rowid, searchtext_index(text) FROM message WHERE text <> '';

CREATE TRIGGER message_fts_update AFTER UPDATE OF text ON message BEGIN
  INSERT INTO message_fts (message_fts, rowid, text)
  SELECT 'delete', OLD.rowid, searchtext_index(OLD.text) WHERE OLD.text <> '';
  INSERT INTO message_fts (rowid, text) SELECT NEW.rowid, searchtext_index(NEW.text) WHERE NEW.text <> '';
END;

CREATE TRIGGER message_fts_delete AFTER DELETE ON message WHEN OLD.text <> '' BEGIN
  INSERT INTO message_fts (message_fts, rowid, text) VALUES ('delete', OLD.rowid, searchtext_index(OLD.text));
END;
