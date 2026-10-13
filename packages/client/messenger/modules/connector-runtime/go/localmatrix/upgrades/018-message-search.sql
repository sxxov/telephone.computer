-- v18: Search device messages (C105)
-- One row per message part that shows text: the current text of the part (its
-- latest edit, else the original) under the sequence of the local_event row
-- that holds it. The table stores only the index, not the text again
-- (contentless), and searchtext.IndexText writes Chinese runs as characters
-- and pairs. chat_key lets a search within one chat intersect the index
-- instead of reading the chat. Writes to local_event maintain it in the same
-- transaction; rows that existed before this upgrade are added in bounded
-- batches by the store's background indexer, tracked below.
CREATE VIRTUAL TABLE local_event_search USING fts5(
    body,
    chat_key,
    content = '',
    contentless_delete = 1,
    tokenize = 'unicode61 remove_diacritics 2'
);
CREATE TABLE local_event_search_progress (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    target_sequence INTEGER NOT NULL CHECK (target_sequence >= 0),
    cursor_sequence INTEGER NOT NULL CHECK (cursor_sequence >= 0 AND cursor_sequence <= target_sequence)
);
INSERT INTO local_event_search_progress(id, target_sequence, cursor_sequence)
    SELECT 1, COALESCE(MAX(sequence), 0), 0 FROM local_event;
