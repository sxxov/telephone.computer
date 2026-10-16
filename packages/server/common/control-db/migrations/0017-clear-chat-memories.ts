import { sql, type Kysely, type Migration } from "kysely";
import { JOB_JSON_MAX_LENGTH } from "../limits";

export const clearChatMemoriesMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    // The `clear_chat_memories` control job (P3-17) needs its kind in the jobs table's CHECK, which SQLite
    // cannot widen in place: the table is rebuilt with the same columns, rows and indexes. `send_email` leaves
    // the list, since email sign-in and its jobs are gone (0016). Dropping the old table also removes the
    // stream tickets that reference it (ON DELETE CASCADE); they live seconds and a device asks for a new one.
    await sql`CREATE TABLE jobs_next (
      id TEXT NOT NULL PRIMARY KEY,
      kind TEXT NOT NULL CHECK (kind IN (
        'provision_tenant', 'migrate_tenant', 'apply_outbox', 'source_delete',
        'embed_backfill', 'clear_chat_memories', 'window', 'history',
        'source_change', 'suggest', 'refine'
      )),
      tenant_id TEXT,
      chat_key TEXT,
      group_id TEXT,
      idempotency_key TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN (
        'queued', 'leased', 'succeeded', 'failed_retryable', 'failed_final', 'cancelled'
      )),
      priority INTEGER NOT NULL,
      attempt INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL,
      lease_owner TEXT,
      lease_expires_at INTEGER,
      lease_generation INTEGER NOT NULL DEFAULT 0,
      run_after INTEGER NOT NULL,
      progress TEXT NOT NULL DEFAULT '{}' CHECK (
        json_valid(progress) AND json_type(progress) = 'object'
        AND length(progress) <= ${sql.lit(JOB_JSON_MAX_LENGTH)}
      ),
      payload TEXT NOT NULL DEFAULT '{}' CHECK (
        json_valid(payload) AND json_type(payload) = 'object'
        AND length(payload) <= ${sql.lit(JOB_JSON_MAX_LENGTH)}
      ),
      result_summary TEXT NOT NULL DEFAULT '{}' CHECK (
        json_valid(result_summary) AND json_type(result_summary) = 'object'
        AND length(result_summary) <= ${sql.lit(JOB_JSON_MAX_LENGTH)}
      ),
      error_code TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`.execute(db);
    await sql`INSERT INTO jobs_next (id, kind, tenant_id, chat_key, group_id, idempotency_key,
        state, priority, attempt, max_attempts, lease_owner, lease_expires_at, lease_generation,
        run_after, progress, payload, result_summary, error_code, created_at, updated_at)
      SELECT id, kind, tenant_id, chat_key, group_id, idempotency_key,
        state, priority, attempt, max_attempts, lease_owner, lease_expires_at, lease_generation,
        run_after, progress, payload, result_summary, error_code, created_at, updated_at
      FROM jobs`.execute(db);
    await sql`DROP TABLE jobs`.execute(db);
    await sql`ALTER TABLE jobs_next RENAME TO jobs`.execute(db);
    await sql`CREATE UNIQUE INDEX jobs_idempotency_unique
      ON jobs (idempotency_key)
      WHERE state NOT IN ('failed_final', 'cancelled')`.execute(db);
    await sql`CREATE UNIQUE INDEX jobs_leased_chat_unique
      ON jobs (tenant_id, chat_key)
      WHERE state = 'leased' AND kind IN ('window', 'history', 'source_change')`.execute(
      db,
    );
    await sql`CREATE UNIQUE INDEX jobs_queued_apply_outbox_unique
      ON jobs (tenant_id)
      WHERE state = 'queued' AND kind = 'apply_outbox'`.execute(db);
    await sql`CREATE INDEX jobs_queued_priority
      ON jobs (priority, created_at) WHERE state = 'queued'`.execute(db);
    await sql`CREATE INDEX jobs_leased_expiry
      ON jobs (lease_expires_at) WHERE state = 'leased'`.execute(db);
    await sql`CREATE UNIQUE INDEX jobs_tenant_migration_lease
      ON jobs (tenant_id) WHERE kind = 'migrate_tenant' AND state = 'leased'`.execute(
      db,
    );
    await sql`CREATE INDEX jobs_history_run
      ON jobs (json_extract(payload, '$.historyRunId'), state)
      WHERE kind = 'history'`.execute(db);
    await sql`CREATE INDEX jobs_tenant ON jobs (tenant_id)
      WHERE tenant_id IS NOT NULL`.execute(db);
  },
};
