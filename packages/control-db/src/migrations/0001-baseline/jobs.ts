import { sql } from "kysely";
import { JOB_JSON_MAX_LENGTH } from "../../limits";

export const jobsStatements = [
  sql`CREATE TABLE jobs (
    id TEXT NOT NULL PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN (
      'send_email', 'provision_tenant', 'migrate_tenant', 'apply_outbox',
      'source_delete', 'embed_backfill', 'window', 'history', 'source_change',
      'suggest', 'refine'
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
  )`,
  sql`CREATE UNIQUE INDEX jobs_idempotency_unique
    ON jobs (idempotency_key)
    WHERE state NOT IN ('failed_final', 'cancelled')`,
  sql`CREATE UNIQUE INDEX jobs_leased_chat_unique
    ON jobs (tenant_id, chat_key)
    WHERE state = 'leased' AND kind IN ('window', 'history', 'source_change')`,
  sql`CREATE UNIQUE INDEX jobs_queued_apply_outbox_unique
    ON jobs (tenant_id)
    WHERE state = 'queued' AND kind = 'apply_outbox'`,
  sql`CREATE INDEX jobs_queued_priority
    ON jobs (priority, created_at) WHERE state = 'queued'`,
  sql`CREATE INDEX jobs_leased_expiry
    ON jobs (lease_expires_at) WHERE state = 'leased'`,
  sql`CREATE TABLE history_runs (
    id TEXT NOT NULL PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    chat_key TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('active', 'paused', 'cancelled', 'done')),
    windows_total INTEGER NOT NULL,
    windows_committed INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
];
