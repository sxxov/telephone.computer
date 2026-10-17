import { sql } from "kysely";
import type { ControlDb } from "../client";
import {
  USAGE_COMMIT_PRUNE_BATCH_SIZE,
  USAGE_COMMIT_RETENTION_MS,
  USAGE_RELEASE_BATCH_SIZE,
} from "../limits";
import { historyRunOf } from "./assignment-sql";
import { usageEdge } from "./space-usage";

/**
 * A reservation is finished when nothing can settle it any more: a job that is not queued, leased or waiting for a
 * retry (it succeeded and spent what it reserved, failed for good, or was cancelled), or a history run that is
 * done or cancelled, whose jobs are all over, or that no longer exists. Paused runs and queued jobs keep theirs.
 */
const FINISHED = sql<boolean>`(
  (r.kind = 'job' AND NOT EXISTS (SELECT 1 FROM jobs AS j WHERE j.id = r.owner_id
    AND j.state IN ('queued', 'leased', 'failed_retryable')))
  OR (r.kind = 'run' AND (
    NOT EXISTS (SELECT 1 FROM history_runs AS h WHERE h.id = r.owner_id AND h.state IN ('active', 'paused'))
    OR NOT EXISTS (SELECT 1 FROM jobs AS j WHERE j.kind = 'history' AND ${historyRunOf("j")} = r.owner_id
      AND j.state IN ('queued', 'leased', 'failed_retryable'))))
)`;

/**
 * Gives back the messages that finished jobs and runs reserved and did not settle (a failure, a cancellation,
 * windows a run never committed), and tells the members' feeds when that makes work possible again. It also
 * deletes the usage records of windows committed more than `USAGE_COMMIT_RETENTION_MS` ago, which no replay
 * reaches. Bounded per call; returns how many it released and pruned. A read that finds nothing due takes no
 * write lock.
 */
export async function sweepUsage(
  control: ControlDb,
  sweep: r<{ now: number }>,
  signal: AbortSignal,
): Promise<{ released: number; pruned: number }> {
  signal.throwIfAborted();
  const finished = await control.run(
    sql`SELECT r.owner_id, r.group_id, r.period_start FROM usage_reservations AS r
      WHERE ${FINISHED} ORDER BY r.created_at, r.owner_id LIMIT ${USAGE_RELEASE_BATCH_SIZE}`,
  );
  const cutoff = sweep.now - USAGE_COMMIT_RETENTION_MS;
  const old = await control.db
    .selectFrom("usage_commits")
    .select("job_id")
    .where("created_at", "<", cutoff)
    .limit(1)
    .executeTakeFirst();
  if (finished.rows.length === 0 && old === undefined)
    return { released: 0, pruned: 0 };
  // libSQL erases result types; the statement returns these two text columns and an integer.
  const owners = finished.rows.map((row) => row.owner_id as string);
  const periods = new Map(
    finished.rows.map((row) => [
      `${row.group_id as string}:${Number(row.period_start)}`,
      { group: row.group_id as string, start: Number(row.period_start) },
    ]),
  );
  const results = await control.withWriteRetry(
    () =>
      control.batch([
        sql`DELETE FROM usage_reservations WHERE owner_id IN (${sql.join(owners.length === 0 ? [sql`NULL`] : owners)})`,
        ...[...periods.values()].flatMap((period) =>
          usageEdge(period.group, period.start, sweep.now),
        ),
        sql`DELETE FROM usage_commits WHERE rowid IN (
          SELECT rowid FROM usage_commits WHERE created_at < ${cutoff}
          ORDER BY created_at LIMIT ${USAGE_COMMIT_PRUNE_BATCH_SIZE})`,
      ]),
    signal,
  );
  return {
    released: results[0]!.rowsAffected,
    pruned: results.at(-1)!.rowsAffected,
  };
}
