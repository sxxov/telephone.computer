-- Message search is made anew as 0004 made it, to name the words the index makes of a message's text. The triggers
-- give FTS5's 'delete' command the words a row was indexed with, which they make again from its text with
-- searchtext_index and FTS5's tokenizer; if either makes other words than it did, a delete leaves the indexed ones
-- behind or corrupts the index. So the latest migration that makes message_fts names the digests of what
-- shared/searchtext's IndexText writes for a fixed corpus (core/store's indexCorpus) and of the tokens FTS5 makes of
-- that, and a test holds both to them: a change to IndexText, or a SQLite whose unicode61 tokenizes otherwise, as a
-- go-sqlite3 bump could bring, fails until a new migration makes the index anew, from every row's text as they now
-- make it, and names the new digests.
-- IndexText digest: 0ef6d0e99a35906019b4510fa074e9e65865cbaf42fa823a3cff4e20dedcfefd
-- FTS5 tokens digest: ff9c7958ee9c56db00324da694e75f9fb9d1ae3f448cadaa92567ca7c7244724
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
