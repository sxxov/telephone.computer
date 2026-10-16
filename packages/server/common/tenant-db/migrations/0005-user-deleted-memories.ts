/**
 * Memories the user deletes (P3-17), expand-only (C114). An invalidation
 * gains the reason `user_deleted`: the user's delete or clear of a chat's
 * memories invalidates them like a deleted source does, one row per cited
 * source, so memories stay immutable and nothing is hard-deleted.
 *
 * SQLite cannot widen a CHECK in place, so the table is rebuilt with the
 * same columns, rows, uniqueness and immutability trigger. No table
 * references it, and a reader or writer of version 1 to 4 still reads and
 * writes it: a `source_*` reason is accepted as before, and an older reader
 * meets `user_deleted` only in a row this version wrote.
 */
export const userDeletedMemoriesStatements: readonly string[] = [
  `CREATE TABLE memory_invalidations_next (
    id TEXT PRIMARY KEY NOT NULL,
    memory_id TEXT NOT NULL REFERENCES memories(id),
    source_ref_id TEXT NOT NULL REFERENCES source_messages(id),
    reason TEXT NOT NULL
      CHECK (reason IN ('source_deleted', 'source_edited', 'user_deleted')),
    invalidated_at INTEGER NOT NULL,
    UNIQUE (memory_id, source_ref_id, reason)
  )`,
  `INSERT INTO memory_invalidations_next (id, memory_id, source_ref_id, reason, invalidated_at)
    SELECT id, memory_id, source_ref_id, reason, invalidated_at FROM memory_invalidations`,
  `DROP TABLE memory_invalidations`,
  `ALTER TABLE memory_invalidations_next RENAME TO memory_invalidations`,
  `CREATE TRIGGER memory_invalidations_immutable BEFORE UPDATE ON memory_invalidations
    BEGIN SELECT RAISE(ABORT, 'tenant_memory_invalidation_immutable'); END`,
];
