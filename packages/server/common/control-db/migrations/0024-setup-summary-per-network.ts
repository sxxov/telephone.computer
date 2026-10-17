import { sql, type Kysely, type Migration } from "kysely";

export const setupSummaryPerNetworkMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    // The write bound of the setup summary is per network (FT-08, C131): a phone has a connection for each
    // network and each sends its own summary, so one device-wide stamp made them race, and the losers waited
    // for a change that might never come. The bound now compares that network's own `reportedAt`, which each
    // entry of `setup_summary` already holds (0023 wrote it), so existing rows need no backfill and nothing
    // reads the device-wide `setup_summary_at` any more.
    await sql`ALTER TABLE devices DROP COLUMN setup_summary_at`.execute(db);
  },
};
