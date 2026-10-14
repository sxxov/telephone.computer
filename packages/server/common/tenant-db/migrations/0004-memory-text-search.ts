import { SEARCH_TOKENIZER } from "../search-text";

/**
 * Memory text search (P3-05b, C105), expand-only (C114). The baseline's
 * `memory_fts` had no chat column and nothing ever wrote or read it, so it is
 * replaced: no reader version uses it.
 *
 * `memory_fts_rows` holds each memory's index text (`indexText`) and chat
 * under an integer id, and `memory_fts` indexes it as an external content
 * table. A row's insert trigger writes the index, so a row and its index
 * entry commit together, and `ON CONFLICT (memory_id) DO NOTHING` makes a
 * repeated write a no-op. The chat column lets a search name its chats in the
 * match, so the index yields only their rows. Memories are immutable, so their
 * rows are too.
 */
export const memoryTextSearchStatements: readonly string[] = [
  `DROP TABLE memory_fts`,
  `CREATE TABLE memory_fts_rows (
    id INTEGER PRIMARY KEY,
    memory_id TEXT NOT NULL UNIQUE REFERENCES memories(id),
    chat_key TEXT NOT NULL,
    body TEXT NOT NULL
  )`,
  `CREATE VIRTUAL TABLE memory_fts USING fts5(
    chat_key, body, content = 'memory_fts_rows', content_rowid = 'id',
    tokenize = '${SEARCH_TOKENIZER}'
  )`,
  `CREATE TRIGGER memory_fts_rows_index AFTER INSERT ON memory_fts_rows
    BEGIN INSERT INTO memory_fts (rowid, chat_key, body) VALUES (NEW.id, NEW.chat_key, NEW.body); END`,
  `CREATE TRIGGER memory_fts_rows_immutable BEFORE UPDATE ON memory_fts_rows
    BEGIN SELECT RAISE(ABORT, 'tenant_memory_text_immutable'); END`,
  `CREATE TRIGGER memory_fts_rows_unindex AFTER DELETE ON memory_fts_rows
    BEGIN INSERT INTO memory_fts (memory_fts, rowid, chat_key, body)
      VALUES ('delete', OLD.id, OLD.chat_key, OLD.body); END`,
];
