import { sql, type Kysely, type Migration } from "kysely";

export const controlSuggestionPublicationMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await sql`CREATE TABLE suggestion_slot_generations (
      group_id TEXT NOT NULL REFERENCES paid_groups (id) ON DELETE CASCADE,
      target_key TEXT NOT NULL CHECK (length(target_key) BETWEEN 1 AND 2048),
      generation INTEGER NOT NULL DEFAULT 0 CHECK (generation >= 0),
      PRIMARY KEY (group_id, target_key)
    )`.execute(db);

    await sql`CREATE TABLE suggestion_publications (
      suggestion_id TEXT PRIMARY KEY REFERENCES group_suggestions (id) ON DELETE CASCADE,
      slot_generation INTEGER NOT NULL CHECK (slot_generation >= 1),
      source_revision TEXT NOT NULL CHECK (length(source_revision) BETWEEN 1 AND 256),
      context_revision TEXT NOT NULL CHECK (length(context_revision) BETWEEN 1 AND 256),
      memory_revision TEXT NOT NULL CHECK (length(memory_revision) BETWEEN 1 AND 256),
      model_revision TEXT NOT NULL CHECK (length(model_revision) BETWEEN 1 AND 256),
      prompt_revision TEXT NOT NULL CHECK (length(prompt_revision) BETWEEN 1 AND 256),
      reply_language TEXT NOT NULL CHECK (length(reply_language) BETWEEN 1 AND 64)
    )`.execute(db);
  },

  async down(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db.schema.dropTable("suggestion_publications").ifExists().execute();
    await db.schema
      .dropTable("suggestion_slot_generations")
      .ifExists()
      .execute();
  },
};
