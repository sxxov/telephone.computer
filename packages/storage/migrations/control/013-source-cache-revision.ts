import { sql, type Kysely, type Migration, type Transaction } from "kysely";

export const controlSourceCacheRevisionMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        await sql`ALTER TABLE paid_groups ADD COLUMN source_cache_revision INTEGER NOT NULL DEFAULT 0
        CHECK(source_cache_revision BETWEEN 0 AND 9007199254740991)`.execute(
          trx,
        );
        await sql`ALTER TABLE group_suggestions ADD COLUMN group_source_cache_revision INTEGER NOT NULL DEFAULT 0
        CHECK(group_source_cache_revision BETWEEN 0 AND 9007199254740991)`.execute(
          trx,
        );
      });
  },
  async down(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        const state = await sql<{ used: number }>`SELECT (
        EXISTS(SELECT 1 FROM paid_groups WHERE source_cache_revision != 0)
        OR EXISTS(SELECT 1 FROM group_suggestions WHERE group_source_cache_revision != 0)
      ) AS used`.execute(trx);
        if (state.rows[0]?.used !== 0)
          throw new Error("Cannot remove a used source cache revision");
        await sql`ALTER TABLE group_suggestions DROP COLUMN group_source_cache_revision`.execute(
          trx,
        );
        await sql`ALTER TABLE paid_groups DROP COLUMN source_cache_revision`.execute(
          trx,
        );
      });
  },
};
