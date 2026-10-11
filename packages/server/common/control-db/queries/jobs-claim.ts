import { sql } from "kysely";
import type { ControlDb } from "../client";
import { isFencingConflict } from "./jobs-errors";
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
  const { job } = input;
  // Capacity is a soft bound: concurrent MVCC replicas may exceed it by their count.
  const inserted = await sql<Job>`INSERT INTO jobs (
    id, kind, tenant_id, chat_key, group_id, idempotency_key, priority,
    max_attempts, run_after, payload, created_at, updated_at
  ) SELECT ${job.id}, ${job.kind}, ${job.tenant_id}, ${job.chat_key}, ${job.group_id},
    ${job.idempotency_key}, ${job.priority}, ${job.max_attempts}, ${job.run_after},
    ${job.payload}, ${job.created_at}, ${job.updated_at}
  WHERE (SELECT COUNT(*) FROM jobs WHERE state = 'queued') < ${input.maxQueuedJobs}
  ON CONFLICT (idempotency_key) WHERE state NOT IN ('failed_final', 'cancelled')
  DO NOTHING RETURNING *`.execute(control.db);
  if (inserted.rows[0] !== undefined)
    return { kind: "enqueued", jobId: job.id };
  const existing = await control.db
    .selectFrom("jobs")
    .select("id")
    .where("idempotency_key", "=", job.idempotency_key)
    .where("state", "not in", ["failed_final", "cancelled"])
    .executeTakeFirst();
  return existing === undefined
    ? { kind: "capacity_exhausted" }
    : { kind: "duplicate", jobId: existing.id };
}

export async function claimJob(
  control: ControlDb,
  input: r<ClaimInput>,
): Promise<Job | null> {
  if (input.kinds.length === 0) return null;
  const eligible = control.db
    .selectFrom("jobs")
    .where("state", "=", "queued")
    .where("kind", "in", input.kinds)
    .where("run_after", "<=", input.now);
  const count = eligible.select(sql<number>`count(*)`.as("count"));
  const candidate = eligible
    .select("id")
    .orderBy("priority")
    .orderBy("created_at")
    .limit(1)
    .offset(sql<number>`min(${input.offset}, max((${count}) - 1, 0))`);
  const job = await control.db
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
    .returningAll()
    .executeTakeFirst();
  return job ?? null;
}

export async function claimJobById(
  control: ControlDb,
  input: r<ClaimByIdInput>,
): Promise<ClaimByIdResult> {
  try {
    const job = await control.db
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
      .executeTakeFirst();
    return job === undefined
      ? { kind: "not_claimable" }
      : { kind: "claimed", job };
  } catch (error) {
    if (isFencingConflict(error)) return { kind: "busy" };
    throw error;
  }
}
