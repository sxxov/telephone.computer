import { sql, type Compilable } from "kysely";
import type { ControlDb } from "../client";
import { isLeaseGuardFailure } from "./jobs-errors";
import type { JobEffects, LeaseRef } from "./jobs-types";

export function liveLease(input: r<LeaseRef>) {
  return sql<boolean>`id = ${input.jobId} AND state = 'leased'
    AND lease_owner = ${input.owner} AND lease_generation = ${input.leaseGeneration}
    AND lease_expires_at > ${input.now}`;
}

export async function readJobLease(control: ControlDb, input: r<LeaseRef>) {
  const job = await control.db
    .selectFrom("jobs")
    .selectAll()
    .where(liveLease(input))
    .executeTakeFirst();
  return job ?? null;
}

export async function runLeaseBatch(
  control: ControlDb,
  lease: r<LeaseRef>,
  effects: r<JobEffects>,
  update: r<Compilable>,
) {
  const guard = sql`INSERT INTO job_lease_guards (job_id, valid)
    VALUES (${lease.jobId}, (SELECT COUNT(*) FROM jobs WHERE ${liveLease(lease)}))`;
  const clear = sql`DELETE FROM job_lease_guards WHERE job_id = ${lease.jobId}`;
  try {
    const results = await control.batch([
      guard.compile(control.db),
      ...effects,
      update.compile(),
      clear.compile(control.db),
    ]);
    return {
      kind: "ok" as const,
      rows: results[effects.length + 1]?.rows ?? [],
    };
  } catch (error) {
    if (isLeaseGuardFailure(error)) return { kind: "lost" as const };
    throw error;
  }
}
