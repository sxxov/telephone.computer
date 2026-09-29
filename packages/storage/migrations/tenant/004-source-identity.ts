import { sql, type Kysely, type Migration } from "kysely";

export const tenantSourceIdentityMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    const legacy = await sql<{
      count: number;
    }>`SELECT COUNT(*) AS count FROM source_refs`.execute(db);
    if ((legacy.rows[0]?.count ?? 0) !== 0) {
      throw new Error(
        "Source identity migration requires explicit part mapping for existing source references",
      );
    }
    await sql`ALTER TABLE source_refs ADD COLUMN parent_key TEXT
      CHECK (parent_key IS NOT NULL AND length(parent_key) > 0)`.execute(db);
    await sql`ALTER TABLE source_refs ADD COLUMN part_present INTEGER
      CHECK (part_present IS NOT NULL AND part_present IN (0, 1))`.execute(db);
    await sql`ALTER TABLE source_refs ADD COLUMN part_id TEXT
      CHECK ((part_present = 0 AND part_id IS NULL)
        OR (part_present = 1 AND part_id IS NOT NULL))`.execute(db);
    await sql`ALTER TABLE source_refs ADD COLUMN status TEXT
      CHECK (status IS NOT NULL AND status IN ('present', 'deleted'))`.execute(
      db,
    );
    await sql`CREATE INDEX source_refs_parent ON source_refs (parent_key)`.execute(
      db,
    );

    await sql`CREATE TABLE source_parent_heads (
      parent_key TEXT PRIMARY KEY,
      status TEXT NOT NULL CHECK (status IN ('active', 'deleted')),
      generation INTEGER NOT NULL CHECK (generation >= 1),
      revision_id TEXT,
      changed_at TEXT NOT NULL
    )`.execute(db);
    await sql`CREATE TABLE source_change_intents (
      id TEXT PRIMARY KEY,
      parent_key TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('upsert', 'delete_part', 'delete_message')),
      operation_payload TEXT NOT NULL,
      result_ref_id TEXT REFERENCES source_refs (id),
      parent_generation INTEGER NOT NULL CHECK (parent_generation >= 1),
      invalidated_memories INTEGER NOT NULL CHECK (invalidated_memories >= 0),
      created_at TEXT NOT NULL,
      processed_at TEXT
    )`.execute(db);
    await sql`CREATE INDEX source_change_intents_pending
      ON source_change_intents (created_at, id)
      WHERE processed_at IS NULL`.execute(db);
  },
};
