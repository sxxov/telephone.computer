import { sql, type Kysely, type Migration } from "kysely";

export const historyRunsMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    // The run's identity for a repeated request: a digest of its window list, so posting
    // the same plan again finds the run instead of importing the history twice.
    await sql`ALTER TABLE history_runs ADD COLUMN plan_digest TEXT NOT NULL DEFAULT ''`.execute(
      db,
    );
    // The device's content-free message counts for the history the run covers.
    await sql`ALTER TABLE history_runs ADD COLUMN discovered_messages INTEGER NOT NULL DEFAULT 0
      CHECK (discovered_messages >= 0)`.execute(db);
    await sql`ALTER TABLE history_runs ADD COLUMN fetched_messages INTEGER NOT NULL DEFAULT 0
      CHECK (fetched_messages >= 0 AND fetched_messages <= discovered_messages)`.execute(
      db,
    );
    // Messages in the run's committed and unavailable windows, kept with each window's state.
    await sql`ALTER TABLE history_runs ADD COLUMN processed_messages INTEGER NOT NULL DEFAULT 0
      CHECK (processed_messages >= 0)`.execute(db);
    await sql`ALTER TABLE history_runs ADD COLUMN unavailable_messages INTEGER NOT NULL DEFAULT 0
      CHECK (unavailable_messages >= 0)`.execute(db);
    // One live run per plan; a cancelled run's plan can be started again.
    await sql`CREATE UNIQUE INDEX history_runs_plan
      ON history_runs (tenant_id, chat_key, plan_digest) WHERE state <> 'cancelled'`.execute(
      db,
    );
    // A chat's runs, newest first, for the status pages.
    await sql`CREATE INDEX history_runs_chat
      ON history_runs (tenant_id, chat_key, id)`.execute(db);
    // A run's windows (content-free) and what became of each one.
    await sql`CREATE TABLE history_run_windows (
      history_run_id TEXT NOT NULL REFERENCES history_runs (id) ON DELETE CASCADE,
      window_index INTEGER NOT NULL CHECK (window_index >= 0),
      from_seq INTEGER NOT NULL CHECK (from_seq >= 0),
      through_seq INTEGER NOT NULL CHECK (through_seq >= from_seq),
      message_count INTEGER NOT NULL
        CHECK (message_count >= 0 AND message_count <= through_seq - from_seq + 1),
      digest TEXT NOT NULL
        CHECK (length(digest) = 64 AND digest NOT GLOB '*[^0-9a-f]*'),
      state TEXT NOT NULL DEFAULT 'pending'
        CHECK (state IN ('pending', 'committed', 'unavailable')),
      PRIMARY KEY (history_run_id, window_index)
    )`.execute(db);
    // Whether a run has windows left, without reading the ones already done.
    await sql`CREATE INDEX history_run_windows_pending
      ON history_run_windows (history_run_id) WHERE state = 'pending'`.execute(
      db,
    );
    // A run's jobs: assignment, status, pause and cancel find them through their payload.
    await sql`CREATE INDEX jobs_history_run
      ON jobs (json_extract(payload, '$.historyRunId'), state)
      WHERE kind = 'history'`.execute(db);
  },
};
