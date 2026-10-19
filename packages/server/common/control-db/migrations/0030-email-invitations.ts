import { sql, type Kysely, type Migration } from "kysely";
import { JOB_JSON_MAX_LENGTH } from "../limits";

// Invites matched to the invitee's sign-in email (C137), replacing invitation codes. An invite no longer carries a
// token: the invitee's app lists the invites for the address they signed in with and accepts or declines one by its
// id. SQLite cannot drop a NOT NULL column, so the table is rebuilt without `token_hash`, with `declined_at`, and
// with one invite per Space and address (inviting an address again renews its row), and with `emailed_at` for
// the invite email (the owner's answer of 2026-10-19: invites also go out by email). Addresses are stored
// normalised, as the API now writes them; of earlier duplicate rows the newest is kept. The `send_invite_email`
// control job needs its kind in the jobs table's CHECK, so that table is rebuilt as 0017 rebuilt it: every row and
// column is copied, leased and queued jobs included, and its indexes are made again. As in 0017, dropping the old
// table removes the stream tickets that reference it (ON DELETE CASCADE); they live seconds and a device asks again.
export const emailInvitationsMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    await sql`CREATE TABLE group_invitations_next (
      id TEXT NOT NULL PRIMARY KEY,
      group_id TEXT NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
      invited_by TEXT NOT NULL,
      email TEXT NOT NULL CHECK (length(email) > 0 AND email = lower(trim(email))),
      role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL CHECK (expires_at > created_at),
      consumed_by TEXT,
      consumed_at INTEGER,
      revoked_at INTEGER,
      declined_at INTEGER,
      emailed_at INTEGER,
      CHECK ((consumed_by IS NULL) = (consumed_at IS NULL))
    )`.execute(db);
    await sql`INSERT INTO group_invitations_next
      (id, group_id, invited_by, email, role, created_at, expires_at, consumed_by, consumed_at, revoked_at)
      SELECT id, group_id, invited_by, lower(trim(email)), role, created_at, expires_at,
        consumed_by, consumed_at, revoked_at
      FROM (SELECT *, row_number() OVER (
          PARTITION BY group_id, lower(trim(email)) ORDER BY created_at DESC, id DESC) AS newest
        FROM group_invitations)
      WHERE newest = 1`.execute(db);
    await sql`DROP TABLE group_invitations`.execute(db);
    await sql`ALTER TABLE group_invitations_next RENAME TO group_invitations`.execute(
      db,
    );
    // One invite per Space and address; it also serves disposal, which removes a deleted Space's invites by group.
    await sql`CREATE UNIQUE INDEX group_invitations_address
      ON group_invitations (group_id, email)`.execute(db);
    // The invitee's list: the unanswered invites for one address.
    await sql`CREATE INDEX group_invitations_recipient ON group_invitations (email, id)
      WHERE consumed_at IS NULL AND revoked_at IS NULL AND declined_at IS NULL`.execute(
      db,
    );
    await rebuildJobs(db);
  },
};

/** The jobs table with `send_invite_email` among its kinds: the same columns, rows and indexes as 0017 left. */
async function rebuildJobs(db: Kysely<Record<string, unknown>>) {
  const json = (column: string) =>
    sql`${sql.raw(column)} TEXT NOT NULL DEFAULT '{}' CHECK (
      json_valid(${sql.raw(column)}) AND json_type(${sql.raw(column)}) = 'object'
      AND length(${sql.raw(column)}) <= ${sql.lit(JOB_JSON_MAX_LENGTH)})`;
  await sql`CREATE TABLE jobs_next (
    id TEXT NOT NULL PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN (
      'provision_tenant', 'migrate_tenant', 'apply_outbox', 'source_delete',
      'embed_backfill', 'clear_chat_memories', 'send_invite_email', 'window', 'history',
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
    ${json("progress")},
    ${json("payload")},
    ${json("result_summary")},
    error_code TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`.execute(db);
  const columns =
    sql.raw(`id, kind, tenant_id, chat_key, group_id, idempotency_key, state, priority,
    attempt, max_attempts, lease_owner, lease_expires_at, lease_generation, run_after, progress, payload,
    result_summary, error_code, created_at, updated_at`);
  await sql`INSERT INTO jobs_next (${columns}) SELECT ${columns} FROM jobs`.execute(
    db,
  );
  await sql`DROP TABLE jobs`.execute(db);
  await sql`ALTER TABLE jobs_next RENAME TO jobs`.execute(db);
  for (const index of [
    sql`CREATE UNIQUE INDEX jobs_idempotency_unique ON jobs (idempotency_key)
      WHERE state NOT IN ('failed_final', 'cancelled')`,
    sql`CREATE UNIQUE INDEX jobs_leased_chat_unique ON jobs (tenant_id, chat_key)
      WHERE state = 'leased' AND kind IN ('window', 'history', 'source_change')`,
    sql`CREATE UNIQUE INDEX jobs_queued_apply_outbox_unique ON jobs (tenant_id)
      WHERE state = 'queued' AND kind = 'apply_outbox'`,
    sql`CREATE INDEX jobs_queued_priority ON jobs (priority, created_at) WHERE state = 'queued'`,
    sql`CREATE INDEX jobs_leased_expiry ON jobs (lease_expires_at) WHERE state = 'leased'`,
    sql`CREATE UNIQUE INDEX jobs_tenant_migration_lease ON jobs (tenant_id)
      WHERE kind = 'migrate_tenant' AND state = 'leased'`,
    sql`CREATE INDEX jobs_history_run ON jobs (json_extract(payload, '$.historyRunId'), state)
      WHERE kind = 'history'`,
    sql`CREATE INDEX jobs_tenant ON jobs (tenant_id) WHERE tenant_id IS NOT NULL`,
  ])
    await index.execute(db);
}
