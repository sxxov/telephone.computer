-- What a row stands for: a message, a notice a network passed on in its own words, a call, or an event. A row written
-- before the store kept the kind is a message, as it was drawn. A call's media_json holds the call's action message in
-- upstream's encoding, which says whether it was by video.
ALTER TABLE message ADD COLUMN kind TEXT NOT NULL DEFAULT 'message' CHECK (kind IN ('message', 'notice', 'call', 'event') /* enum core.v1.RowKind */);

-- Search indexes what people wrote, messages and notices. A call's and an event's text is the network's English about
-- it, which no search should find. A row never indexed is never deleted from message_fts either: told to delete a row
-- it does not hold, FTS5 corrupts the contentless table.
DROP TRIGGER message_fts_insert;
DROP TRIGGER message_fts_update;
DROP TRIGGER message_fts_delete;

CREATE TRIGGER message_fts_insert AFTER INSERT ON message
WHEN NEW.text <> ''
  AND NEW.kind IN ('message' /* enum core.v1.RowKind */, 'notice' /* enum core.v1.RowKind */)
BEGIN
  INSERT INTO message_fts (rowid, text)
  SELECT NEW.rowid, searchtext_index_as(target, NEW.text) FROM search_rebuild;
END;

CREATE TRIGGER message_fts_update AFTER UPDATE OF text, kind ON message BEGIN
  INSERT INTO message_fts (message_fts, rowid, text)
  SELECT 'delete', OLD.rowid, searchtext_index_as(
    CASE WHEN OLD.rowid > cursor AND OLD.rowid <= high_water THEN source ELSE target END, OLD.text)
  FROM search_rebuild
  WHERE OLD.text <> '' AND OLD.kind IN ('message' /* enum core.v1.RowKind */, 'notice' /* enum core.v1.RowKind */);
  INSERT INTO message_fts (rowid, text)
  SELECT NEW.rowid, searchtext_index_as(
    CASE WHEN NEW.rowid > cursor AND NEW.rowid <= high_water THEN source ELSE target END, NEW.text)
  FROM search_rebuild
  WHERE NEW.text <> '' AND NEW.kind IN ('message' /* enum core.v1.RowKind */, 'notice' /* enum core.v1.RowKind */);
END;

CREATE TRIGGER message_fts_delete AFTER DELETE ON message
WHEN OLD.text <> ''
  AND OLD.kind IN ('message' /* enum core.v1.RowKind */, 'notice' /* enum core.v1.RowKind */)
BEGIN
  INSERT INTO message_fts (message_fts, rowid, text)
  SELECT 'delete', OLD.rowid, searchtext_index_as(
    CASE WHEN OLD.rowid > cursor AND OLD.rowid <= high_water THEN source ELSE target END, OLD.text)
  FROM search_rebuild;
END;
