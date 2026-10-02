import { sql, type Kysely, type Migration } from "kysely";

export const tenantSourceTimePrecisionMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await sql`ALTER TABLE source_parent_heads ADD COLUMN original_message_at_exact TEXT
      CHECK (original_message_at_exact IS NULL OR (
        length(original_message_at_exact) = 30
        AND original_message_at_exact GLOB
          '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]Z'
        AND original_message_at IS NOT NULL
        AND original_message_at = substr(original_message_at_exact, 1, 23) || 'Z'
      ))`.execute(db);
    await sql`ALTER TABLE source_change_intents ADD COLUMN original_message_at_exact TEXT
      CHECK (original_message_at_exact IS NULL OR (
        length(original_message_at_exact) = 30
        AND original_message_at_exact GLOB
          '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]Z'
      ))`.execute(db);
  },

  async down(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    const state = await sql<{ captured: number }>`SELECT
      EXISTS (SELECT 1 FROM source_parent_heads WHERE original_message_at_exact IS NOT NULL)
      OR EXISTS (SELECT 1 FROM source_change_intents WHERE original_message_at_exact IS NOT NULL)
      AS captured`.execute(db);
    if (state.rows[0]?.captured !== 0) {
      throw new Error("Cannot remove captured source time precision");
    }
    await sql`ALTER TABLE source_parent_heads DROP COLUMN original_message_at_exact`.execute(
      db,
    );
    await sql`ALTER TABLE source_change_intents DROP COLUMN original_message_at_exact`.execute(
      db,
    );
  },
};
