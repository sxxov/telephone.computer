-- Memory search (RFC §7.5): Space search's candidates from a member's file. memory_fts indexes each memory's content as
-- shared/searchtext's IndexText writes it, through searchtext_index, for the BM25 candidates; the indexes below serve
-- the chat's recent memories and the memories about the same people. A memory never changes, so it is indexed once,
-- when it is added, and leaves the index with its row. Unlike core.sqlite's message_fts, the index keeps its own copy of
-- the text it was given, so a delete removes the words it indexed even after IndexText writes otherwise; a query that a
-- later IndexText plans may then miss an older row's words until a migration indexes every row anew. secure-delete
-- leaves no deleted memory's words in the index's pages.
CREATE VIRTUAL TABLE memory_fts USING fts5 (text, tokenize = 'unicode61 remove_diacritics 2');

INSERT INTO memory_fts (memory_fts, rank) VALUES ('secure-delete', 1);

INSERT INTO memory_fts (rowid, text) SELECT rowid, searchtext_index(content) FROM memories;

CREATE TRIGGER memory_fts_insert AFTER INSERT ON memories BEGIN
  INSERT INTO memory_fts (rowid, text) VALUES (NEW.rowid, searchtext_index(NEW.content));
END;

CREATE TRIGGER memory_fts_delete AFTER DELETE ON memories BEGIN
  DELETE FROM memory_fts WHERE rowid = OLD.rowid;
END;

-- A chat's memories, newest first: its recent ones.
CREATE INDEX memories_recent ON memories (chat_key, created_at);

-- The memories each person stated, and those about each person.
CREATE INDEX memories_speaker ON memories (speaker);

CREATE INDEX memories_subject ON memories (subject);
