import { sql } from "kysely";
import type { ControlDb } from "../client";
import { requeuedState } from "./assignment-sql";
import type { Job, JobStatistics, ReapInput, ReapResult } from "./jobs-types";

export async function reapJobs(
  control: ControlDb,
  input: r<ReapInput>,
): Promise<ReapResult> {
  const expired = control.db
    .selectFrom("jobs")
    .select("id")
    .where("state", "=", "leased")
    .where("lease_expires_at", "<=", input.now)
    .orderBy("lease_expires_at")
    .orderBy("id")
    .limit(input.limit);
  // The expired job's machine must be recreated before it runs anything again.
  const dirtyMachines = control.db
    .updateTable("worker_machines")
    .set({ state: "dirty", job_id: null, updated_at: input.now })
    .where("job_id", "in", expired)
    .where("state", "in", ["assigned", "running"]);
  const requeue = control.db
    .updateTable("jobs")
    .set({
      state: sql<
        Job["state"]
      >`CASE WHEN attempt >= max_attempts THEN 'failed_final' ELSE ${requeuedState("jobs")} END`,
      error_code: "lease_expired",
      lease_owner: null,
      lease_expires_at: null,
      run_after: input.now,
      updated_at: input.now,
      payload: sql<string>`CASE WHEN kind = 'send_email' AND attempt >= max_attempts
      THEN '{}' ELSE payload END`,
    })
    .where("id", "in", expired)
    .where("state", "=", "leased")
    .where("lease_expires_at", "<=", input.now)
    .returning(["kind", "state"]);
  const results = await control.batch([dirtyMachines, requeue]);
  const rows = results[1]?.rows ?? [];
  const counts = new Map<string, number>();
  let failedFinal = 0;
  for (const row of rows) {
    if (typeof row.kind !== "string")
      throw new TypeError("Job kind must be TEXT");
    counts.set(row.kind, (counts.get(row.kind) ?? 0) + 1);
    if (row.state === "failed_final") failedFinal += 1;
  }
  return {
    total: rows.length,
    failedFinal,
    requeued: rows.length - failedFinal,
    expired: [...counts].map(([kind, count]) => ({ kind, count })),
  };
}

export async function jobStatistics(
  control: ControlDb,
  now: number,
): Promise<JobStatistics[]> {
  const result = await sql<JobStatistics>`SELECT kind,
    SUM(CASE WHEN state = 'queued' THEN 1 ELSE 0 END) AS queued,
    SUM(CASE WHEN state = 'leased' THEN 1 ELSE 0 END) AS leased,
    COALESCE(MAX(CASE WHEN state = 'queued' THEN max(0, ${now} - created_at) END), 0)
      AS queueAgeMs
    FROM jobs WHERE state IN ('queued', 'leased') GROUP BY kind`.execute(
    control.db,
  );
  return result.rows;
}
