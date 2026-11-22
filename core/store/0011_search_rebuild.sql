-- Format 7 is already complete. A later format migration updates desired to its own migration number.
CREATE TABLE search_rebuild (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  source INTEGER NOT NULL,
  target INTEGER NOT NULL,
  desired INTEGER NOT NULL,
  cursor INTEGER NOT NULL CHECK (cursor >= 0),
  high_water INTEGER NOT NULL CHECK (high_water >= cursor)
) STRICT;

INSERT INTO search_rebuild (id, source, target, desired, cursor, high_water) VALUES (1, 7, 7, 7, 0, 0);

DROP TRIGGER message_fts_insert;
DROP TRIGGER message_fts_update;
DROP TRIGGER message_fts_delete;

-- AUTOINCREMENT assigns new rows above a transition's high-water mark, including after a delete.
CREATE TRIGGER message_fts_insert AFTER INSERT ON message WHEN NEW.text <> '' BEGIN
  INSERT INTO message_fts (rowid, text)
  SELECT NEW.rowid, searchtext_index_as(target, NEW.text) FROM search_rebuild;
END;

CREATE TRIGGER message_fts_update AFTER UPDATE OF text ON message BEGIN
  INSERT INTO message_fts (message_fts, rowid, text)
  SELECT 'delete', OLD.rowid, searchtext_index_as(
    CASE WHEN OLD.rowid > cursor AND OLD.rowid <= high_water THEN source ELSE target END, OLD.text)
  FROM search_rebuild WHERE OLD.text <> '';
  INSERT INTO message_fts (rowid, text)
  SELECT NEW.rowid, searchtext_index_as(
    CASE WHEN NEW.rowid > cursor AND NEW.rowid <= high_water THEN source ELSE target END, NEW.text)
  FROM search_rebuild WHERE NEW.text <> '';
END;

CREATE TRIGGER message_fts_delete AFTER DELETE ON message WHEN OLD.text <> '' BEGIN
  INSERT INTO message_fts (message_fts, rowid, text)
  SELECT 'delete', OLD.rowid, searchtext_index_as(
    CASE WHEN OLD.rowid > cursor AND OLD.rowid <= high_water THEN source ELSE target END, OLD.text)
  FROM search_rebuild;
END;

-- A format migration queues a request while a range is active. An idle request, or the step that exhausts an
-- active range with a queued request, opens the next range in the same transaction, without walking message rows.
CREATE TRIGGER search_rebuild_begin AFTER UPDATE ON search_rebuild
WHEN NEW.cursor = NEW.high_water AND NEW.desired <> NEW.target BEGIN
  UPDATE search_rebuild SET source = NEW.target, target = NEW.desired, cursor = 0,
    high_water = coalesce((SELECT seq FROM sqlite_sequence WHERE name = 'message'), 0)
  WHERE id = NEW.id;
END;
