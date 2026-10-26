import { sql, type Kysely, type Migration } from "kysely";

// OpenAI's spend limit (C141). The owner sets the monthly limit in the OpenAI project; the system learns of it only
// from OpenAI's refusals. The one row says when OpenAI last refused a call for it, so every API replica (and a
// replica that restarts) holds new paid work back for the same stretch after a refusal. It carries no content.
// Dropped by 0032 (C143): the table stays created here because staging applied this migration.
export const llmSpendLimitMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    await sql`CREATE TABLE llm_spend_limit (
      id INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
      refused_at INTEGER NOT NULL CHECK (refused_at >= 0)
    )`.execute(db);
  },
};
