import { sql, type Kysely, type Migration } from "kysely";

export const replyableListingMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    // A chat's replyable targets in a time range, in (sent_at, target_key) order, for the
    // group listing (P2-06); target keys break ties between messages sent at the same time.
    await sql`CREATE INDEX replyable_targets_chat_time
      ON replyable_targets (canonical_chat_id, sent_at, target_key)`.execute(
      db,
    );
  },
};
