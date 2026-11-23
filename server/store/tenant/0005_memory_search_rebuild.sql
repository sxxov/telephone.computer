-- Memory search's rebuild (proposal 0025, as core.sqlite's 0011 is message search's): a change to shared/searchtext's
-- encoding re-indexes memory_fts in bounded steps after the server serves (store.RebuildSearchStep), never in a
-- migration. A search format is named by the core migration that set it; format 7 is complete here, as 0004 wrote it.
-- A later format migration sets desired to its number, and opens a range of rows to convert in the same transaction,
-- without walking memories: rows in (cursor, high_water] are still in source, and every other row is in target. Idle
-- is cursor = high_water.
CREATE TABLE search_rebuild (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  source INTEGER NOT NULL,
  target INTEGER NOT NULL,
  desired INTEGER NOT NULL,
  cursor INTEGER NOT NULL CHECK (cursor >= 0),
  high_water INTEGER NOT NULL CHECK (high_water >= cursor)
) STRICT;

INSERT INTO search_rebuild (id, source, target, desired, cursor, high_water) VALUES (1, 7, 7, 7, 0, 0);

-- memories has no AUTOINCREMENT, so a new row can take a rowid inside an open range once the rows above it are
-- deleted: it is indexed in the format of the range it falls in, which the step then converts. memory_fts keeps its own
-- copy of what it indexed, so 0004's delete trigger removes a row's words whichever format wrote them.
DROP TRIGGER memory_fts_insert;

CREATE TRIGGER memory_fts_insert AFTER INSERT ON memories BEGIN
  INSERT INTO memory_fts (rowid, text)
  SELECT NEW.rowid, searchtext_index_as(
    CASE WHEN NEW.rowid > cursor AND NEW.rowid <= high_water THEN source ELSE target END, NEW.content)
  FROM search_rebuild;
END;

-- A format migration that finds a range open sets only desired. An idle request, or the step that exhausts a range
-- with a request queued, opens the next range in the same transaction.
CREATE TRIGGER search_rebuild_begin AFTER UPDATE ON search_rebuild
WHEN NEW.cursor = NEW.high_water AND NEW.desired <> NEW.target BEGIN
  UPDATE search_rebuild SET source = NEW.target, target = NEW.desired, cursor = 0,
    high_water = coalesce((SELECT max(rowid) FROM memories), 0)
  WHERE id = NEW.id;
END;
