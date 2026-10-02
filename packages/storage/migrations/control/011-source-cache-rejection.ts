import { sql, type Kysely, type Migration, type Transaction } from "kysely";

export const controlSourceCacheRejectionMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        await sql`CREATE TABLE source_cache_barriers_new (
        owner_tenant_id TEXT NOT NULL REFERENCES tenants (tenant_id) ON DELETE CASCADE,
        operation_id TEXT NOT NULL CHECK (length(operation_id) BETWEEN 1 AND 256),
        chat_key TEXT NOT NULL CHECK (length(chat_key) > 0),
        operation_payload TEXT NOT NULL CHECK (length(operation_payload) > 0),
        state TEXT NOT NULL CHECK (state IN ('pending', 'settled', 'rejected')),
        prepared_at TEXT NOT NULL,
        settled_at TEXT,
        original_message_at_exact TEXT
          CHECK (original_message_at_exact IS NULL OR (
            length(original_message_at_exact) = 30
            AND original_message_at_exact GLOB
              '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]Z'
          )),
        PRIMARY KEY (owner_tenant_id, operation_id),
        CHECK ((state = 'pending' AND settled_at IS NULL)
          OR (state IN ('settled', 'rejected') AND settled_at IS NOT NULL))
      )`.execute(trx);
        await sql`INSERT INTO source_cache_barriers_new
        (owner_tenant_id, operation_id, chat_key, operation_payload, state,
          prepared_at, settled_at, original_message_at_exact)
        SELECT owner_tenant_id, operation_id, chat_key, operation_payload, state,
          prepared_at, settled_at, original_message_at_exact
        FROM source_cache_barriers`.execute(trx);
        await trx.schema.dropTable("source_cache_barriers").execute();
        await sql`ALTER TABLE source_cache_barriers_new RENAME TO source_cache_barriers`.execute(
          trx,
        );
        await sql`CREATE UNIQUE INDEX source_cache_barriers_one_pending_chat
        ON source_cache_barriers (owner_tenant_id, chat_key)
        WHERE state = 'pending'`.execute(trx);
      });
  },

  async down(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        const state = await sql<{ captured: number }>`SELECT EXISTS (
        SELECT 1 FROM source_cache_barriers WHERE state = 'rejected'
      ) AS captured`.execute(trx);
        if (state.rows[0]?.captured !== 0) {
          throw new Error("Cannot remove rejected source cache barriers");
        }
        await sql`CREATE TABLE source_cache_barriers_previous (
        owner_tenant_id TEXT NOT NULL REFERENCES tenants (tenant_id) ON DELETE CASCADE,
        operation_id TEXT NOT NULL CHECK (length(operation_id) BETWEEN 1 AND 256),
        chat_key TEXT NOT NULL CHECK (length(chat_key) > 0),
        operation_payload TEXT NOT NULL CHECK (length(operation_payload) > 0),
        state TEXT NOT NULL CHECK (state IN ('pending', 'settled')),
        prepared_at TEXT NOT NULL,
        settled_at TEXT,
        original_message_at_exact TEXT
          CHECK (original_message_at_exact IS NULL OR (
            length(original_message_at_exact) = 30
            AND original_message_at_exact GLOB
              '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]Z'
          )),
        PRIMARY KEY (owner_tenant_id, operation_id),
        CHECK ((state = 'pending' AND settled_at IS NULL)
          OR (state = 'settled' AND settled_at IS NOT NULL))
      )`.execute(trx);
        await sql`INSERT INTO source_cache_barriers_previous
        (owner_tenant_id, operation_id, chat_key, operation_payload, state,
          prepared_at, settled_at, original_message_at_exact)
        SELECT owner_tenant_id, operation_id, chat_key, operation_payload, state,
          prepared_at, settled_at, original_message_at_exact
        FROM source_cache_barriers`.execute(trx);
        await trx.schema.dropTable("source_cache_barriers").execute();
        await sql`ALTER TABLE source_cache_barriers_previous RENAME TO source_cache_barriers`.execute(
          trx,
        );
        await sql`CREATE UNIQUE INDEX source_cache_barriers_one_pending_chat
        ON source_cache_barriers (owner_tenant_id, chat_key)
        WHERE state = 'pending'`.execute(trx);
      });
  },
};
