import { sql, type RawBuilder } from "kysely";

/**
 * The machine manager's assignment order (`@server/common/jobs/assignment-order`):
 * worker kinds from first to last, and the most history jobs one tenant may
 * hold machines for at once.
 */
export type AssignmentOrder = {
  readonly kinds: readonly string[];
  readonly maxRunningHistoryJobsPerTenant: number;
};

/** A job's place in the kind order; a kind outside it sorts last. */
export function kindRank(
  alias: string,
  order: r<AssignmentOrder>,
): RawBuilder<number> {
  const cases = order.kinds.map(
    (kind, index) => sql`WHEN ${sql.lit(kind)} THEN ${sql.lit(index)}`,
  );
  return sql<number>`(CASE ${sql.ref(`${alias}.kind`)} ${sql.join(cases, sql` `)}
    ELSE ${sql.lit(order.kinds.length)} END)`;
}

/** The history run a job's payload names; null for other kinds. */
export function historyRunOf(alias: string): RawBuilder<string | null> {
  return sql<
    string | null
  >`json_extract(${sql.ref(`${alias}.payload`)}, '$.historyRunId')`;
}

/** A history job's run is in one of `states`; false for other kinds. */
export function historyRunIn(
  alias: string,
  states: readonly string[],
): RawBuilder<boolean> {
  return sql<boolean>`(${sql.ref(`${alias}.kind`)} = 'history' AND EXISTS (
    SELECT 1 FROM history_runs AS run WHERE run.id = ${historyRunOf(alias)}
      AND run.state IN (${sql.join(states.map((state) => sql.lit(state)))})))`;
}

/**
 * A paused or cancelled run gets no new machine for its jobs. A finished
 * run's queued job still does: it lost its worker after committing its last
 * window (or waited while a later job finished the run), and on its machine
 * it finds nothing left and completes, instead of waiting for ever (P2-09).
 */
export function runActive(alias: string): RawBuilder<boolean> {
  return sql<boolean>`(${sql.ref(`${alias}.kind`)} <> 'history'
    OR ${historyRunIn(alias, ["active", "done"])})`;
}

/** The tenant holds fewer machines for history jobs than the per-tenant cap. */
export function underHistoryCap(
  alias: string,
  order: r<AssignmentOrder>,
): RawBuilder<boolean> {
  return sql<boolean>`(${sql.ref(`${alias}.kind`)} <> 'history' OR (
    SELECT COUNT(*) FROM worker_machines AS held
    JOIN jobs AS other ON other.id = held.job_id
    WHERE held.state IN ('assigned', 'running') AND other.kind = 'history'
      AND other.tenant_id = ${sql.ref(`${alias}.tenant_id`)})
    < ${order.maxRunningHistoryJobsPerTenant})`;
}

/**
 * The state a requeued job returns to: a history job of a cancelled run is
 * cancelled instead, so it never waits in the queue for a run that ended.
 */
export function requeuedState(alias: string): RawBuilder<string> {
  return sql<string>`(CASE WHEN ${historyRunIn(alias, ["cancelled"])}
    THEN 'cancelled' ELSE 'queued' END)`;
}
