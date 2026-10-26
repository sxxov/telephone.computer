import { sql, type Kysely, type Migration } from "kysely";

// OpenAI's spend limit keeps no shared state (C143). Migration 0031 held the time of the last refusal so that every
// replica held new paid work back; now every call asks OpenAI again, and a refused job waits in its own row. The
// table went out to staging with 0031, so it is dropped here and 0031 stays in the list.
export const dropLlmSpendLimitMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    await sql`DROP TABLE llm_spend_limit`.execute(db);
  },
};
