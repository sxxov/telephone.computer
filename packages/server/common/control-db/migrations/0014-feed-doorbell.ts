import { sql, type Kysely, type Migration } from "kysely";

export const feedDoorbellMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    // The last feed position the API rang the user's devices for, and when (M4d, C120). A feed is due when
    // its head is past `rung_seq`; `rung_at` spaces the rings of a busy feed.
    await sql`ALTER TABLE change_feeds
      ADD COLUMN rung_seq INTEGER NOT NULL DEFAULT 0 CHECK (rung_seq >= 0)`.execute(
      db,
    );
    await sql`ALTER TABLE change_feeds ADD COLUMN rung_at INTEGER`.execute(db);
    // Changes written before this migration ring nothing: devices read them when they next start.
    await sql`UPDATE change_feeds SET rung_seq = head_seq`.execute(db);
    // The API's sweep reads only the due feeds, so a tick with nothing due reads no rows.
    await sql`CREATE INDEX change_feeds_due ON change_feeds (user_id)
      WHERE head_seq > rung_seq`.execute(db);
  },
};
