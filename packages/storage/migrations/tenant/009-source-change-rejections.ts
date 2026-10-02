import { sql, type Kysely, type Migration, type Transaction } from "kysely";

export const tenantSourceChangeRejectionsMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await sql`CREATE TABLE source_change_rejections (
      id TEXT NOT NULL PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 256),
      operation_payload TEXT NOT NULL CHECK (length(operation_payload) > 0),
      original_message_at_exact TEXT
        CHECK (original_message_at_exact IS NULL OR (
          length(original_message_at_exact) = 30
          AND original_message_at_exact GLOB
            '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]Z'
        )),
      reason TEXT NOT NULL
        CHECK (reason IN ('head_conflict', 'source_time_conflict', 'parent_deleted')),
      created_at TEXT NOT NULL
    )`.execute(db);
  },

  async down(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        const state = await sql<{ captured: number }>`SELECT EXISTS (
        SELECT 1 FROM source_change_rejections
      ) AS captured`.execute(trx);
        if (state.rows[0]?.captured !== 0) {
          throw new Error("Cannot remove captured source change rejections");
        }
        await trx.schema.dropTable("source_change_rejections").execute();
      });
  },
};
