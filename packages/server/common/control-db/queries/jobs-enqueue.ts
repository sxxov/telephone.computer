import { sql, type RawBuilder } from "kysely";
import type { ControlDb } from "../client";
import type {
  EnqueueInput,
  EnqueueManyInput,
  EnqueueResult,
} from "./jobs-types";

export async function enqueueJobs(
  control: ControlDb,
  input: r<EnqueueManyInput>,
): Promise<readonly EnqueueResult[]> {
  if (input.jobs.length === 0) return [];
  const results = await control.batch(
    enqueueStatements(control, input, sql<boolean>`1`),
  );
  return readEnqueueResults(input, results);
}

export function prepareEnqueue(
  control: ControlDb,
  input: r<EnqueueInput>,
  eligible: r<RawBuilder<boolean>>,
) {
  return enqueueStatements(
    control,
    {
      jobs: [input.job],
      maxQueuedJobs: input.maxQueuedJobs,
    },
    eligible,
  );
}

/**
 * The statements that enqueue several prepared jobs inside a caller's batch, when `eligible` holds there; read
 * their results with `readEnqueueResults` over the two results these statements give, at the offset they were put.
 */
export function prepareEnqueueMany(
  control: ControlDb,
  inputs: readonly r<EnqueueInput>[],
  eligible: r<RawBuilder<boolean>>,
) {
  return enqueueStatements(
    control,
    {
      jobs: inputs.map((input) => input.job),
      maxQueuedJobs: inputs[0]?.maxQueuedJobs ?? 0,
    },
    eligible,
  );
}

function enqueueStatements(
  control: ControlDb,
  input: r<EnqueueManyInput>,
  eligible: r<RawBuilder<boolean>>,
) {
  const values = input.jobs.map(
    (job, ordinal) => sql`(
    ${job.id}, ${job.kind}, ${job.tenant_id}, ${job.chat_key}, ${job.group_id},
    ${job.idempotency_key}, ${job.priority}, ${job.max_attempts}, ${job.run_after},
    ${job.payload}, ${job.created_at}, ${job.updated_at}, ${ordinal})`,
  );
  const insert = sql`WITH incoming (
    id, kind, tenant_id, chat_key, group_id, idempotency_key, priority,
    max_attempts, run_after, payload, created_at, updated_at, ordinal
  ) AS (VALUES ${sql.join(values)}), candidates AS (
    SELECT *, row_number() OVER (PARTITION BY idempotency_key ORDER BY ordinal) AS rank FROM incoming
  )
  INSERT INTO jobs (
    id, kind, tenant_id, chat_key, group_id, idempotency_key, priority,
    max_attempts, run_after, payload, created_at, updated_at
  ) SELECT id, kind, tenant_id, chat_key, group_id, idempotency_key, priority,
    max_attempts, run_after, payload, created_at, updated_at FROM candidates
  WHERE rank = 1 AND (${eligible}) AND NOT EXISTS (
    SELECT 1 FROM jobs WHERE jobs.idempotency_key = candidates.idempotency_key
      AND jobs.state NOT IN ('failed_final', 'cancelled')
  ) ORDER BY ordinal LIMIT max(0, ${input.maxQueuedJobs} - (SELECT COUNT(*) FROM jobs WHERE state = 'queued'))
  ON CONFLICT (idempotency_key) WHERE state NOT IN ('failed_final', 'cancelled')
  DO NOTHING RETURNING id`;
  const read = control.db
    .selectFrom("jobs")
    .select(["id", "idempotency_key"])
    .where(
      "idempotency_key",
      "in",
      input.jobs.map((job) => job.idempotency_key),
    )
    .where("state", "not in", ["failed_final", "cancelled"]);
  return [insert.compile(control.db), read.compile()];
}

export function readEnqueueResult(
  input: r<EnqueueInput>,
  results: r<readonly { rows: readonly Record<string, unknown>[] }[]>,
): EnqueueResult {
  return readEnqueueResults(
    { jobs: [input.job], maxQueuedJobs: input.maxQueuedJobs },
    results,
  )[0]!;
}

export function readEnqueueResults(
  input: r<EnqueueManyInput>,
  results: r<readonly { rows: readonly Record<string, unknown>[] }[]>,
): readonly EnqueueResult[] {
  // libSQL batch erases query result types; these statements return only the declared text columns.
  const inserted = new Set(results[0]!.rows.map((row) => row.id as string));
  const existing = new Map(
    results[1]!.rows.map((row) => [
      row.idempotency_key as string,
      row.id as string,
    ]),
  );
  return input.jobs.map((job) => {
    const jobId = existing.get(job.idempotency_key);
    if (jobId === undefined) return { kind: "capacity_exhausted" };
    return { kind: inserted.has(job.id) ? "enqueued" : "duplicate", jobId };
  });
}
