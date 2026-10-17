import { sql, type Kysely, type Migration } from "kysely";

export const deviceSetupSummaryMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    // The content-free setup summary a device's sync service sends (FT-08, C131), kept with the device row:
    // a JSON object keyed by network, each `{ reportedAt, facts }` with fact ids, states, reason codes, counts
    // and times only (the API's strict schema lets nothing else in). `setup_summary_at` is when the device last
    // wrote it, the one clock of the write-rate bound (SETUP_SUMMARY_MIN_INTERVAL_MS), and is null exactly
    // when no summary was ever written. The size check is 64 KiB: three networks of sixteen facts of eight
    // counts each come to about 37 KiB at the schema's largest.
    await sql`ALTER TABLE devices ADD COLUMN setup_summary TEXT
      CHECK (setup_summary IS NULL OR (
        json_valid(setup_summary) AND json_type(setup_summary) = 'object' AND length(setup_summary) <= 65536))`.execute(
      db,
    );
    await sql`ALTER TABLE devices ADD COLUMN setup_summary_at INTEGER
      CHECK (setup_summary_at IS NULL OR (setup_summary_at >= 0 AND setup_summary IS NOT NULL))`.execute(
      db,
    );
  },
};
