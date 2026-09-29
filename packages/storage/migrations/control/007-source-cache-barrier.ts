import { sql, type Kysely, type Migration } from "kysely";

export const controlSourceCacheBarrierMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await sql`CREATE TABLE source_cache_barriers (
      owner_tenant_id TEXT NOT NULL REFERENCES tenants (tenant_id) ON DELETE CASCADE,
      operation_id TEXT NOT NULL CHECK (length(operation_id) BETWEEN 1 AND 256),
      chat_key TEXT NOT NULL CHECK (length(chat_key) > 0),
      operation_payload TEXT NOT NULL CHECK (length(operation_payload) > 0),
      state TEXT NOT NULL CHECK (state IN ('pending', 'settled')),
      prepared_at TEXT NOT NULL,
      settled_at TEXT,
      PRIMARY KEY (owner_tenant_id, operation_id),
      CHECK ((state = 'pending' AND settled_at IS NULL)
        OR (state = 'settled' AND settled_at IS NOT NULL))
    )`.execute(db);
    await sql`CREATE UNIQUE INDEX source_cache_barriers_one_pending_chat
      ON source_cache_barriers (owner_tenant_id, chat_key)
      WHERE state = 'pending'`.execute(db);
  },

  async down(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db.schema.dropTable("source_cache_barriers").ifExists().execute();
  },
};
