import { sql, type RawBuilder } from "kysely";

const WORKER_KINDS = [
  "window",
  "history",
  "source_change",
  "suggest",
  "refine",
];
const FENCING_KINDS = ["window", "history", "source_change"];

function list(values: readonly string[]) {
  return sql.join(values.map((value) => sql.lit(value)));
}

/**
 * A queued worker job is assignable when it has no machine yet and, for a fencing
 * job, no other fencing job of its chat is leased or holds a machine.
 */
function assignable(alias: string, now: number): RawBuilder<boolean> {
  const job = sql.ref(alias);
  const fencing = list(FENCING_KINDS);
  return sql<boolean>`${job}.state = 'queued'
    AND ${job}.kind IN (${list(WORKER_KINDS)}) AND ${job}.run_after <= ${now}
    AND NOT EXISTS (SELECT 1 FROM worker_machines AS held
      WHERE held.job_id = ${job}.id AND held.state IN ('assigned', 'running'))
    AND NOT (${job}.kind IN (${fencing}) AND (
      EXISTS (SELECT 1 FROM jobs AS leased WHERE leased.state = 'leased'
        AND leased.kind IN (${fencing}) AND leased.tenant_id = ${job}.tenant_id
        AND leased.chat_key = ${job}.chat_key)
      OR EXISTS (SELECT 1 FROM worker_machines AS busy
        JOIN jobs AS other ON other.id = busy.job_id
        WHERE busy.state IN ('assigned', 'running') AND other.id <> ${job}.id
          AND other.kind IN (${fencing}) AND other.tenant_id = ${job}.tenant_id
          AND other.chat_key = ${job}.chat_key)))`;
}

export function assignableJobs(now: number, limit: number) {
  return sql<{
    id: string;
    kind: string;
    tenant_id: string | null;
    chat_key: string | null;
    fencing: number;
    created_at: number;
    run_after: number;
  }>`SELECT candidate.id, candidate.kind, candidate.tenant_id, candidate.chat_key,
      candidate.kind IN (${list(FENCING_KINDS)}) AS fencing,
      candidate.created_at, candidate.run_after
    FROM jobs AS candidate WHERE ${assignable("candidate", now)}
    ORDER BY candidate.priority, candidate.created_at LIMIT ${limit}`;
}

/** Moves the most recently used free machine to the job, so surplus machines reach the idle TTL. */
export function assignStatement(jobId: string, now: number) {
  return sql<{ machine_id: string }>`UPDATE worker_machines
    SET state = 'assigned', job_id = ${jobId}, updated_at = ${now}
    WHERE machine_id = (SELECT machine_id FROM worker_machines
      WHERE destroyed_at IS NULL AND state IN ('idle', 'dirty')
      ORDER BY updated_at DESC, machine_id LIMIT 1)
    AND state IN ('idle', 'dirty')
    AND EXISTS (SELECT 1 FROM jobs AS candidate
      WHERE candidate.id = ${jobId} AND ${assignable("candidate", now)})
    RETURNING machine_id`;
}

export function stillAssignable(jobId: string, now: number) {
  return sql<{ assignable: number }>`SELECT EXISTS (
    SELECT 1 FROM jobs AS candidate
    WHERE candidate.id = ${jobId} AND ${assignable("candidate", now)}) AS assignable`;
}

/** Inserts a creating row only below the pool cap and when fewer creates are pending than jobs waiting. */
export function reserveStatement(
  input: r<{
    name: string;
    imageDigest: string;
    now: number;
    maxMachines: number;
    waiting: number;
  }>,
) {
  return sql<{ machine_id: string }>`INSERT INTO worker_machines (
      machine_id, state, job_id, image_digest, recreated_at, created_at,
      destroyed_at, updated_at)
    SELECT ${input.name}, 'creating', NULL, ${input.imageDigest}, NULL,
      ${input.now}, NULL, ${input.now}
    WHERE (SELECT COUNT(*) FROM worker_machines WHERE destroyed_at IS NULL)
        < ${input.maxMachines}
      AND (SELECT COUNT(*) FROM worker_machines
        WHERE destroyed_at IS NULL AND state = 'creating') < ${input.waiting}
    RETURNING machine_id`;
}

export const liveCount = sql<{
  live: number;
}>`SELECT COUNT(*) AS live FROM worker_machines WHERE destroyed_at IS NULL`;

/** Frees machines whose job finished: a running job no longer leased by it, or an assigned job no longer queued. */
export function releaseStatement(now: number) {
  return sql<{ machine_id: string }>`UPDATE worker_machines
    SET state = 'dirty', job_id = NULL, updated_at = ${now}
    WHERE destroyed_at IS NULL AND (
      (state = 'running' AND NOT EXISTS (SELECT 1 FROM jobs
        WHERE jobs.id = worker_machines.job_id AND jobs.state = 'leased'
          AND jobs.lease_owner = worker_machines.machine_id))
      OR (state = 'assigned' AND NOT EXISTS (SELECT 1 FROM jobs
        WHERE jobs.id = worker_machines.job_id AND jobs.state = 'queued')))
    RETURNING machine_id`;
}

/** Moves machines in the given states that have not changed since the cutoff to destroyed. */
export function retireStatement(
  states: readonly string[],
  cutoff: number,
  now: number,
  limit: number,
) {
  return sql<{ machine_id: string }>`UPDATE worker_machines
    SET state = 'destroyed', job_id = NULL, updated_at = ${now}
    WHERE machine_id IN (SELECT machine_id FROM worker_machines
      WHERE destroyed_at IS NULL AND state IN (${list(states)})
        AND updated_at <= ${cutoff}
      ORDER BY updated_at, machine_id LIMIT ${limit})
    AND state IN (${list(states)}) AND updated_at <= ${cutoff}
    RETURNING machine_id`;
}
