import { sql, type Kysely, type Migration } from "kysely";

// History pause (BP-04, C134). History spends at most the import gift plus a share of a period's messages before it
// pauses itself, so the usage state the members' feeds are told gains a state, "live work only" (2), and a Space can
// choose to continue for the rest of its period; a member can pause their own history in a Space.
export const historyPauseMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    // A CHECK cannot be widened in place, so `space_usage` is rebuilt with the same rows: `notified_state` also
    // allows 2, and `history_continued` says the Space chose to let history use the rest of this period (a new
    // period's row starts without it).
    await sql`CREATE TABLE space_usage_next (
      group_id TEXT NOT NULL,
      period_start INTEGER NOT NULL,
      period_end INTEGER NOT NULL,
      quota INTEGER NOT NULL CHECK (quota >= 0),
      live_messages INTEGER NOT NULL DEFAULT 0 CHECK (live_messages >= 0),
      history_messages INTEGER NOT NULL DEFAULT 0 CHECK (history_messages >= 0),
      gift_used INTEGER NOT NULL DEFAULT 0 CHECK (gift_used >= 0),
      notified_state INTEGER NOT NULL DEFAULT 3 CHECK (notified_state IN (0, 1, 2, 3)),
      history_continued INTEGER NOT NULL DEFAULT 0 CHECK (history_continued IN (0, 1)),
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (group_id, period_start)
    )`.execute(db);
    await sql`INSERT INTO space_usage_next (group_id, period_start, period_end, quota, live_messages,
        history_messages, gift_used, notified_state, updated_at)
      SELECT group_id, period_start, period_end, quota, live_messages, history_messages, gift_used,
        notified_state, updated_at FROM space_usage ORDER BY rowid`.execute(db);
    await sql`DROP TABLE space_usage`.execute(db);
    await sql`ALTER TABLE space_usage_next RENAME TO space_usage`.execute(db);
    // When the member paused their own history in this Space; null while it runs. It is the member's choice and
    // lasts until they resume, whatever the period.
    await sql`ALTER TABLE group_members ADD COLUMN history_paused_at INTEGER`.execute(
      db,
    );
  },
};
