import { sql } from "kysely";

export const accountingStatements = [
  sql`CREATE TABLE usage_ledger (
    job_id TEXT NOT NULL,
    group_id TEXT,
    tenant_id TEXT,
    task TEXT NOT NULL,
    model TEXT NOT NULL,
    input_tokens INTEGER,
    output_tokens INTEGER,
    reasoning_tokens INTEGER,
    cached_tokens INTEGER,
    cost_micros INTEGER,
    usage_known INTEGER NOT NULL CHECK (usage_known IN (0, 1)),
    reserved_cost_micros INTEGER NOT NULL,
    attempt INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (job_id, attempt, task)
  )`,
  sql`CREATE TABLE tenant_outbox_pending (
    tenant_id TEXT NOT NULL PRIMARY KEY,
    pending_seq INTEGER NOT NULL,
    since INTEGER NOT NULL
  )`,
];
