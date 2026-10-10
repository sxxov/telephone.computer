import { sql, type Kysely, type Migration } from "kysely";

export const tenantMemoryCalendarMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    const integrity = await sql`PRAGMA foreign_key_check`.execute(db);
    if (integrity.rows.length !== 0) {
      throw new Error("Tenant calendar migration requires valid foreign keys");
    }
    const state = await sql<{ occupied: number }>`SELECT
      EXISTS(SELECT 1 FROM memory_events) OR
      EXISTS(SELECT 1 FROM processing_receipts) AS occupied`.execute(db);
    if (state.rows[0]?.occupied !== 0) {
      throw new Error("Tenant calendar migration requires empty derived state");
    }
    await sql`ALTER TABLE memory_events DROP COLUMN effective_at`.execute(db);
    await sql`ALTER TABLE memory_events ADD COLUMN source_start_at TEXT NOT NULL`.execute(
      db,
    );
    await sql`ALTER TABLE memory_events ADD COLUMN source_end_at TEXT NOT NULL
      CHECK (source_start_at < source_end_at)`.execute(db);
    await sql`ALTER TABLE processing_receipts ADD COLUMN semantic_digest TEXT NOT NULL
      CHECK (length(semantic_digest) = 64 AND semantic_digest NOT GLOB '*[^0-9a-f]*')`.execute(
      db,
    );
    await sql`CREATE TABLE calendar_entries (
      id TEXT PRIMARY KEY,
      memory_id TEXT NOT NULL REFERENCES memory_events(id),
      previous_entry_id TEXT UNIQUE REFERENCES calendar_entries(id),
      connection_id TEXT NOT NULL,
      chat_key TEXT NOT NULL,
      recorded_at TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('date', 'instant', 'range', 'cancel')),
      from_at TEXT,
      to_at TEXT,
      from_date TEXT,
      to_date TEXT,
      time_zone TEXT,
      time_zone_source_ref_id TEXT REFERENCES source_refs(id),
      CHECK (previous_entry_id IS NULL OR previous_entry_id <> id),
      CHECK (CASE kind
        WHEN 'date' THEN
          from_date IS NOT NULL AND to_date IS NOT NULL AND from_date < to_date
          AND from_at IS NULL AND to_at IS NULL AND time_zone IS NULL
          AND time_zone_source_ref_id IS NULL
        WHEN 'instant' THEN
          from_at IS NOT NULL AND to_at IS NOT NULL AND from_at = to_at
          AND from_date IS NULL AND to_date IS NULL
          AND time_zone IS NOT NULL AND time_zone_source_ref_id IS NOT NULL
        WHEN 'range' THEN
          from_at IS NOT NULL AND to_at IS NOT NULL AND from_at < to_at
          AND from_date IS NULL AND to_date IS NULL
          AND time_zone IS NOT NULL AND time_zone_source_ref_id IS NOT NULL
        WHEN 'cancel' THEN
          previous_entry_id IS NOT NULL
          AND from_at IS NULL AND to_at IS NULL AND from_date IS NULL AND to_date IS NULL
          AND time_zone IS NULL AND time_zone_source_ref_id IS NULL
        ELSE 0 END)
    )`.execute(db);
    await sql`CREATE INDEX calendar_entries_memory ON calendar_entries(memory_id, id)`.execute(
      db,
    );
    await sql`CREATE INDEX calendar_entries_timed_window
      ON calendar_entries(connection_id, chat_key, from_at, id)
      WHERE kind IN ('instant', 'range')`.execute(db);
    await sql`CREATE INDEX calendar_entries_date_window
      ON calendar_entries(connection_id, chat_key, from_date, id)
      WHERE kind = 'date'`.execute(db);
    await sql`CREATE INDEX calendar_entries_history
      ON calendar_entries(connection_id, chat_key, recorded_at DESC, id DESC)`.execute(
      db,
    );
    await sql`CREATE INDEX memory_events_source_order
      ON memory_events(network, account_id, realm_id, conversation_id,
        source_start_at DESC, recorded_at DESC, id DESC)`.execute(db);
  },
};
