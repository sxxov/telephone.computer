import { sql, type RawBuilder } from "kysely";
import {
  kindRank,
  runActive,
  underHistoryCap,
  type AssignmentOrder,
} from "./assignment-sql";
import { historyOpen } from "./history-gate";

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
 * A queued worker job is assignable when it has no machine yet; for a fencing
 * job, no other fencing job of its chat is leased or holds a machine; and for
 * a history job, its run is active, its Space and member have history open (BP-04) and its tenant is below the
 * history cap.
 */
function assignable(
  alias: string,
  now: number,
  order: r<AssignmentOrder>,
): RawBuilder<boolean> {
  const job = sql.ref(alias);
  const fencing = list(FENCING_KINDS);
  return sql<boolean>`${job}.state = 'queued'
    AND ${job}.kind IN (${list(WORKER_KINDS)}) AND ${job}.run_after <= ${now}
    AND ${runActive(alias)} AND ${historyOpen(alias, now)} AND ${underHistoryCap(alias, order)}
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

type Candidate = {
  id: string;
  kind: string;
  tenant_id: string | null;
  chat_key: string | null;
  fencing: number;
  created_at: number;
  run_after: number;
};

/**
 * Queued worker jobs in assignment order (target §4.4, §4.5). Other kinds go
 * first, by the kind order, then priority and age. History jobs follow in
 * per-tenant round-robin: only each chat's next history job is a candidate
 * (a run's windows go oldest first), and a tenant's k-th candidate takes the
 * slot after its running worker jobs, so the tenant with the fewest running
 * jobs goes next; no tenant gets more than the history cap.
 */
export function assignableJobs(
  now: number,
  limit: number,
  order: r<AssignmentOrder>,
) {
  const columns = sql`candidate.id, candidate.kind, candidate.tenant_id,
    candidate.chat_key, candidate.kind IN (${list(FENCING_KINDS)}) AS fencing,
    candidate.created_at, candidate.run_after`;
  return sql<Candidate>`WITH held AS (
      SELECT other.tenant_id, COUNT(*) AS running,
        SUM(other.kind = 'history') AS history
      FROM worker_machines AS busy JOIN jobs AS other ON other.id = busy.job_id
      WHERE busy.state IN ('assigned', 'running') GROUP BY other.tenant_id
    ), others AS (
      SELECT ${columns}, 0 AS part, ${kindRank("candidate", order)} AS sort_a,
        candidate.priority AS sort_b
      FROM jobs AS candidate
      WHERE candidate.kind <> 'history' AND ${assignable("candidate", now, order)}
      ORDER BY sort_a, sort_b, candidate.created_at, candidate.id LIMIT ${limit}
    ), heads AS (
      SELECT candidate.id, row_number() OVER (
        PARTITION BY candidate.tenant_id, candidate.chat_key
        ORDER BY candidate.created_at,
          json_extract(candidate.payload, '$.fromWindow'), candidate.id) AS in_chat
      FROM jobs AS candidate
      WHERE candidate.kind = 'history' AND candidate.state = 'queued'
        AND ${runActive("candidate")} AND ${historyOpen("candidate", now)}
    ), turns AS (
      SELECT ${columns}, row_number() OVER (PARTITION BY candidate.tenant_id
        ORDER BY candidate.created_at, candidate.id) AS turn
      FROM heads JOIN jobs AS candidate ON candidate.id = heads.id
      WHERE heads.in_chat = 1 AND ${assignable("candidate", now, order)}
    ), rotation AS (
      SELECT turns.id, turns.kind, turns.tenant_id, turns.chat_key,
        turns.fencing, turns.created_at, turns.run_after, 1 AS part,
        coalesce(held.running, 0) + turns.turn AS sort_a, 0 AS sort_b
      FROM turns LEFT JOIN held ON held.tenant_id = turns.tenant_id
      WHERE coalesce(held.history, 0) + turns.turn
        <= ${order.maxRunningHistoryJobsPerTenant}
      ORDER BY sort_a, turns.created_at, turns.id LIMIT ${limit}
    )
    SELECT id, kind, tenant_id, chat_key, fencing, created_at, run_after
    FROM (SELECT * FROM others UNION ALL SELECT * FROM rotation)
    ORDER BY part, sort_a, sort_b, created_at, id LIMIT ${limit}`;
}

/** Moves the most recently used free machine to the job, so surplus machines reach the idle TTL. */
export function assignStatement(
  jobId: string,
  now: number,
  order: r<AssignmentOrder>,
) {
  return sql<{ machine_id: string }>`UPDATE worker_machines
    SET state = 'assigned', job_id = ${jobId}, updated_at = ${now}
    WHERE machine_id = (SELECT machine_id FROM worker_machines
      WHERE destroyed_at IS NULL AND state IN ('idle', 'dirty')
      ORDER BY updated_at DESC, machine_id LIMIT 1)
    AND state IN ('idle', 'dirty')
    AND EXISTS (SELECT 1 FROM jobs AS candidate
      WHERE candidate.id = ${jobId} AND ${assignable("candidate", now, order)})
    RETURNING machine_id`;
}

export function stillAssignable(
  jobId: string,
  now: number,
  order: r<AssignmentOrder>,
) {
  return sql<{ assignable: number }>`SELECT EXISTS (
    SELECT 1 FROM jobs AS candidate
    WHERE candidate.id = ${jobId} AND ${assignable("candidate", now, order)}) AS assignable`;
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
