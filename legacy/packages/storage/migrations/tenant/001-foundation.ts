import { sql, type Kysely, type Migration } from "kysely";

export const tenantFoundation: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await sql`CREATE TABLE worker_fence (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      generation INTEGER NOT NULL CHECK (generation >= 0)
    )`.execute(db);

    await sql`INSERT INTO worker_fence (id, generation) VALUES (1, 0)`.execute(
      db,
    );

    await sql`CREATE TABLE source_refs (
      id TEXT PRIMARY KEY,
      message_key TEXT NOT NULL,
      connection_id TEXT NOT NULL,
      network TEXT NOT NULL,
      account_id TEXT NOT NULL,
      realm_id TEXT,
      conversation_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      revision_id TEXT,
      observed_at TEXT NOT NULL,
      UNIQUE (message_key, id)
    )`.execute(db);

    await sql`CREATE TABLE source_heads (
      message_key TEXT PRIMARY KEY,
      current_source_ref_id TEXT NOT NULL,
      FOREIGN KEY (message_key, current_source_ref_id)
        REFERENCES source_refs (message_key, id)
    )`.execute(db);

    await sql`CREATE TABLE memory_events (
      id TEXT PRIMARY KEY,
      connection_id TEXT NOT NULL,
      network TEXT NOT NULL,
      account_id TEXT NOT NULL,
      realm_id TEXT,
      conversation_id TEXT NOT NULL,
      content TEXT NOT NULL,
      recorded_at TEXT NOT NULL,
      effective_at TEXT NOT NULL,
      extraction_version TEXT NOT NULL
    )`.execute(db);

    await sql`CREATE TABLE memory_citations (
      memory_id TEXT NOT NULL REFERENCES memory_events (id),
      source_ref_id TEXT NOT NULL REFERENCES source_refs (id),
      PRIMARY KEY (memory_id, source_ref_id)
    )`.execute(db);

    await sql`CREATE TABLE memory_supersessions (
      old_memory_id TEXT NOT NULL REFERENCES memory_events (id),
      new_memory_id TEXT NOT NULL REFERENCES memory_events (id),
      PRIMARY KEY (old_memory_id, new_memory_id),
      CHECK (old_memory_id <> new_memory_id)
    )`.execute(db);

    await sql`CREATE TABLE memory_invalidations (
      id TEXT PRIMARY KEY,
      memory_id TEXT NOT NULL REFERENCES memory_events (id),
      source_ref_id TEXT NOT NULL REFERENCES source_refs (id),
      reason TEXT NOT NULL CHECK (reason IN ('source_deleted', 'source_edited')),
      invalidated_at TEXT NOT NULL,
      UNIQUE (memory_id, source_ref_id, reason)
    )`.execute(db);

    await sql`CREATE TABLE memory_active (
      memory_id TEXT PRIMARY KEY REFERENCES memory_events (id)
    )`.execute(db);

    await sql`CREATE TABLE processing_receipts (
      job_key TEXT PRIMARY KEY,
      receipt_id TEXT NOT NULL UNIQUE,
      funding_group_id TEXT NOT NULL,
      worker_fence INTEGER NOT NULL,
      memory_id TEXT REFERENCES memory_events (id),
      committed_at TEXT
    )`.execute(db);
  },
};
