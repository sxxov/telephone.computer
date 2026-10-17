import { sql, type Kysely, type Migration } from "kysely";

export const storeCloseMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    // The time the payer's deletion asked for this Google Play subscription to be closed at the store (P3-22): the
    // deletion's batch sets it, the billing sweep calls Play and then clears it, so a Play outage or a crash never
    // forgets a subscription that would keep charging a person with no account. Null for every other subscription.
    await sql`ALTER TABLE store_subscriptions ADD COLUMN close_requested_at INTEGER`.execute(
      db,
    );
    // The sweep takes the oldest requests first; the index holds only the few that are waiting.
    await sql`CREATE INDEX store_subscriptions_closing
      ON store_subscriptions (close_requested_at, id)
      WHERE close_requested_at IS NOT NULL`.execute(db);
  },
};
