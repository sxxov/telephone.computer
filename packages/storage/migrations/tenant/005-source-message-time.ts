import { sql, type Kysely, type Migration } from "kysely";

export const tenantSourceMessageTimeMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await sql`ALTER TABLE source_parent_heads
      ADD COLUMN original_message_at TEXT`.execute(db);
  },
};
