import { sql, type Kysely, type Migration } from "kysely";

export const workerMachinesMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    // When the row last changed state; start timeouts and idle TTLs read it.
    await sql`ALTER TABLE worker_machines ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0`.execute(
      db,
    );
    // One machine per job: a second assignment of the same job cannot commit.
    await sql`CREATE UNIQUE INDEX worker_machines_job_unique
      ON worker_machines (job_id) WHERE state IN ('assigned', 'running')`.execute(
      db,
    );
    // Pool counts and sweeps read only machines that are not confirmed destroyed.
    await sql`CREATE INDEX worker_machines_live
      ON worker_machines (state, updated_at) WHERE destroyed_at IS NULL`.execute(
      db,
    );
  },
};
