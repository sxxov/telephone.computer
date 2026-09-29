import { sql, type Kysely, type Migration } from "kysely";

export const tenantReplyabilityMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await sql`CREATE TABLE replyable_messages (
      message_key TEXT PRIMARY KEY,
      classified_source_ref_id TEXT NOT NULL REFERENCES source_refs (id),
      source_timestamp TEXT NOT NULL,
      classification_revision TEXT NOT NULL,
      replyable INTEGER NOT NULL CHECK (replyable IN (0, 1)),
      classified_at TEXT NOT NULL
    )`.execute(db);
    await sql`CREATE INDEX replyable_messages_date
      ON replyable_messages (replyable, source_timestamp DESC, message_key DESC)`.execute(
      db,
    );
  },
};
