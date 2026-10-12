import assert from "node:assert/strict";
import type { ControlDb } from "@server/common/control-db/client";
import { createJobLifecycle } from "@server/common/jobs/lifecycle";
import type { createLogger } from "@server/common/platform/logger";
import type { Clock } from "@server/common/platform/clock";
import { createUploadLockQueries } from "@server/common/control-db/queries/upload-locks";
import { sql } from "kysely";
import type { JobEffects } from "@server/common/control-db/queries/jobs";
import {
  MVCC_JOB_LIMITS,
  MVCC_COMPAT_LEASE_MS,
  MVCC_UPLOAD_LOCK_TTL_MS,
  MVCC_CONTROL_JOB_KIND,
  MVCC_CONTROL_JOB_MODEL,
} from "./limits";
import { createManualClock } from "../../tests/support/clock";
import { seedDevicesContext } from "../../tests/support/devices-fixture";
import {
  makeJobRegistry,
  createSeededJobRandom,
} from "../../tests/support/job-fixture";

export type MvccClock = ReturnType<typeof createManualClock>;
export type MvccFixtures = Awaited<ReturnType<typeof seedDevicesContext>>;

export async function settleConcurrent<T>(work: readonly Promise<T>[]) {
  const results = await Promise.allSettled(work);
  const values: T[] = [];
  const failures: unknown[] = [];
  for (const result of results) {
    if (result.status === "fulfilled") values.push(result.value);
    else failures.push(result.reason);
  }
  if (failures.length > 0)
    throw new AggregateError(failures, "MVCC concurrent work failed", {
      cause: failures[0],
    });
  return values;
}

export async function groupEpoch(control: ControlDb, groupId: string) {
  return (
    await control.db
      .selectFrom("groups")
      .select("access_epoch")
      .where("id", "=", groupId)
      .executeTakeFirstOrThrow()
  ).access_epoch;
}

export function groupEffect(control: ControlDb, groupId: string) {
  return [
    control.db
      .updateTable("groups")
      .set({ access_epoch: sql`access_epoch + 1` })
      .where("id", "=", groupId)
      .compile(),
  ];
}

export function createMvccUploadActor(
  control: ControlDb,
  clock: Clock,
  actor: r<{ userId: string; sessionId: string; deviceId: string }>,
  signal: AbortSignal,
) {
  const locks = createUploadLockQueries(control, clock, {
    ttlMs: MVCC_UPLOAD_LOCK_TTL_MS,
  });
  return {
    acquire: (chatKey: string) =>
      locks.acquire(
        actor.userId,
        actor.sessionId,
        actor.deviceId,
        chatKey,
        signal,
      ),
    renew: (chatKey: string, generation: number) =>
      locks.renew(
        actor.userId,
        actor.sessionId,
        actor.deviceId,
        chatKey,
        generation,
        signal,
      ),
    release: (chatKey: string, generation: number) =>
      locks.release(
        actor.userId,
        actor.sessionId,
        actor.deviceId,
        chatKey,
        generation,
        signal,
      ),
  };
}

export function seedMvccFixtures(
  control: ControlDb,
  clock: r<Clock>,
  writers: number,
  chatCount = 2,
) {
  return seedDevicesContext(control, clock.now(), {
    chatCount,
    sessionCount: writers + 2,
  });
}

export function createMvccJobLifecycle(
  control: ControlDb,
  clock: r<Clock>,
  logger: r<ReturnType<typeof createLogger>>,
  seed = 1,
) {
  return createJobLifecycle(
    control,
    makeJobRegistry(),
    {
      limits: MVCC_JOB_LIMITS,
      random: createSeededJobRandom(seed),
    },
    clock,
    logger,
  );
}

export async function enqueueMvccJobs(
  jobs: ReturnType<typeof createJobLifecycle>,
  tenantId: string,
  count: number,
  prefix: string,
  signal: AbortSignal,
) {
  const ids: string[] = [];
  const pageSize = MVCC_JOB_LIMITS.enqueueBatchSize;
  for (let offset = 0; offset < count; offset += pageSize) {
    const results = await jobs.enqueueMany(
      Array.from(
        { length: Math.min(pageSize, count - offset) },
        (_, index) => ({
          kind: MVCC_CONTROL_JOB_KIND,
          tenantId,
          priority: 0,
          idempotencyKey: `${prefix}-${offset + index}`,
          payload: { tenantId, model: MVCC_CONTROL_JOB_MODEL },
        }),
      ),
      signal,
    );
    for (const result of results) {
      assert(
        result.kind !== "capacity_exhausted",
        "MVCC fixture capacity exhausted",
      );
      assert.equal(result.kind, "enqueued");
      ids.push(result.jobId);
    }
  }
  return ids;
}

export function createMvccJobLease(
  jobs: ReturnType<typeof createJobLifecycle>,
  job: r<{ id: string; lease_generation: number }>,
  owner: string,
  signal: AbortSignal,
) {
  const lease = { jobId: job.id, owner, leaseGeneration: job.lease_generation };
  return {
    heartbeat: () =>
      jobs.heartbeat({ ...lease, leaseMs: MVCC_COMPAT_LEASE_MS }, signal),
    checkpoint: (effects: r<JobEffects>) =>
      jobs.checkpoint(
        { ...lease, progress: { createDispatched: true }, effects },
        signal,
      ),
    complete: (effects: r<JobEffects>) =>
      jobs.complete({ ...lease, resultSummary: {}, effects }, signal),
    fail: (retryable: boolean) =>
      jobs.fail({ ...lease, retryable, errorCode: "unavailable" }, signal),
  };
}
