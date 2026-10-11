import { sql, type Kysely, type Migration } from "kysely";

export const jobLeaseGuardMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    await sql`CREATE TABLE job_lease_guards (
      job_id TEXT NOT NULL,
      valid INTEGER NOT NULL,
      CONSTRAINT lease_valid CHECK (valid = 1)
    )`.execute(db);
  },
};
