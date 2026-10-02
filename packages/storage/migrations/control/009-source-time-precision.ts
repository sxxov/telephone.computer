import { sql, type Kysely, type Migration } from "kysely";

export const controlSourceTimePrecisionMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await sql`ALTER TABLE source_cache_barriers ADD COLUMN original_message_at_exact TEXT
      CHECK (original_message_at_exact IS NULL OR (
        length(original_message_at_exact) = 30
        AND original_message_at_exact GLOB
          '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]Z'
      ))`.execute(db);
  },

  async down(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    const state = await sql<{ captured: number }>`SELECT EXISTS (
      SELECT 1 FROM source_cache_barriers WHERE original_message_at_exact IS NOT NULL
    ) AS captured`.execute(db);
    if (state.rows[0]?.captured !== 0) {
      throw new Error("Cannot remove captured source time precision");
    }
    await sql`ALTER TABLE source_cache_barriers DROP COLUMN original_message_at_exact`.execute(
      db,
    );
  },
};
