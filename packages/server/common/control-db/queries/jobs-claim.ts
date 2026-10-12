import { sql } from "kysely";
import type { ControlDb } from "../client";
import { isFencingConflict } from "./jobs-errors";
import { enqueueJobs } from "./jobs-enqueue";
import type {
  ClaimByIdInput,
  ClaimByIdResult,
  ClaimInput,
  EnqueueInput,
  EnqueueResult,
  Job,
} from "./jobs-types";

export async function enqueueJob(
  control: ControlDb,
  input: r<EnqueueInput>,
): Promise<EnqueueResult> {
  return (
    await enqueueJobs(control, {
      jobs: [input.job],
      maxQueuedJobs: input.maxQueuedJobs,
    })
  )[0]!;
}

export async function claimJob(
  control: ControlDb,
  input: r<ClaimInput>,
): Promise<Job | null> {
  if (input.kinds.length === 0) return null;
  const capacity = sql<boolean>`(kind <> 'migrate_tenant' OR (
    (SELECT COUNT(*) FROM jobs WHERE kind = 'migrate_tenant' AND state = 'leased')
      < ${input.migrationConcurrency}
    AND NOT EXISTS (SELECT 1 FROM jobs AS active WHERE active.kind = 'migrate_tenant'
      AND active.state = 'leased' AND active.tenant_id = jobs.tenant_id)))`;
  const eligible = control.db
    .selectFrom("jobs")
    .where("state", "=", "queued")
    .where("kind", "in", input.kinds)
    .where("run_after", "<=", input.now)
    .where(capacity);
  const count = eligible.select(sql<number>`count(*)`.as("count"));
  const candidate = eligible
    .select("id")
    .orderBy("priority")
    .orderBy("created_at")
    .limit(1)
    .offset(sql<number>`min(${input.offset}, max((${count}) - 1, 0))`);
  const claim = control.db
    .updateTable("jobs")
    .set({
      state: "leased",
      lease_owner: input.owner,
      lease_expires_at: input.now + input.leaseMs,
      lease_generation: sql<number>`lease_generation + 1`,
      attempt: sql<number>`attempt + 1`,
      updated_at: input.now,
    })
    .where("id", "=", candidate)
    .where("state", "=", "queued")
    .where(capacity)
    .returningAll()
    .compile();
  // A shared write prevents different-row MVCC claims from oversubscribing the lease count.
  const guard = sql`UPDATE tenant_migration_claim_guard
    SET generation = generation + 1 WHERE id = 1`.compile(control.db);
  const results = await control.batch([guard, claim]);
  // The native batch result loses the Kysely type of the RETURNING * statement.
  return (results[1]!.rows[0] as Job | undefined) ?? null;
}

export async function claimJobById(
  control: ControlDb,
  input: r<ClaimByIdInput>,
): Promise<ClaimByIdResult> {
  const claim = control.db
    .updateTable("jobs")
    .set({
      state: "leased",
      lease_owner: input.machineId,
      lease_expires_at: input.now + input.leaseMs,
      lease_generation: sql<number>`lease_generation + 1`,
      attempt: sql<number>`attempt + 1`,
      updated_at: input.now,
    })
    .where("id", "=", input.jobId)
    .where("state", "=", "queued")
    .where("run_after", "<=", input.now)
    .where("kind", "in", [
      "window",
      "history",
      "source_change",
      "suggest",
      "refine",
    ])
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom("worker_machines")
          .select("machine_id")
          .where("machine_id", "=", input.machineId)
          .where("job_id", "=", input.jobId)
          .where("state", "=", "assigned"),
      ),
    )
    .returningAll()
    .compile();
  // The claim proves the recreated machine booted, so the same batch marks it running.
  const running = control.db
    .updateTable("worker_machines")
    .set({ state: "running", updated_at: input.now })
    .where("machine_id", "=", input.machineId)
    .where("job_id", "=", input.jobId)
    .where("state", "=", "assigned")
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom("jobs")
          .select("id")
          .where("id", "=", input.jobId)
          .where("state", "=", "leased")
          .where("lease_owner", "=", input.machineId),
      ),
    )
    .compile();
  try {
    const results = await control.batch([claim, running]);
    // The native batch result loses the Kysely type of the RETURNING * statement.
    const job = results[0]!.rows[0] as Job | undefined;
    return job === undefined
      ? { kind: "not_claimable" }
      : { kind: "claimed", job };
  } catch (error) {
    if (isFencingConflict(error)) return { kind: "busy" };
    throw error;
  }
}
