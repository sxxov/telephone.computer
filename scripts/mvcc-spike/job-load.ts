import assert from "node:assert/strict";
import type { ControlDb } from "@server/common/control-db/client";
import type { Job } from "@server/common/control-db/queries/jobs";
import type { createLogger } from "@server/common/platform/logger";
import {
  createMvccJobLifecycle,
  createMvccJobLease,
  groupEpoch,
  groupEffect,
  settleConcurrent,
  type MvccClock,
  type MvccFixtures,
} from "./fixtures";
import {
  MVCC_JOB_LOAD_COUNT,
  MVCC_JOB_LIMITS,
  MVCC_COMPAT_LEASE_MS,
  MVCC_USAGE_MODEL,
} from "./limits";

type Interval = {
  jobId: string;
  owner: string;
  leaseGeneration: number;
  startedAt: number;
  expiresAt: number;
  completedOwner: string;
  completedGeneration: number;
};

function usageEffect(control: ControlDb, job: r<Job>, clock: r<MvccClock>) {
  return [
    control.db
      .insertInto("usage_ledger")
      .values({
        job_id: job.id,
        attempt: job.attempt,
        task: "extract_window",
        group_id: null,
        tenant_id: job.tenant_id,
        model: MVCC_USAGE_MODEL,
        input_tokens: 0,
        output_tokens: 0,
        reasoning_tokens: 0,
        cached_tokens: 0,
        cost_micros: 0,
        usage_known: 1,
        reserved_cost_micros: 0,
        created_at: clock.now(),
      })
      .compile(),
  ];
}

async function seedMigrationLoad(
  control: ControlDb,
  clock: r<MvccClock>,
  logger: r<ReturnType<typeof createLogger>>,
  signal: AbortSignal,
) {
  const jobs = createMvccJobLifecycle(control, clock, logger);
  const ids: string[] = [];
  const page = MVCC_JOB_LIMITS.enqueueBatchSize;
  for (let offset = 0; offset < MVCC_JOB_LOAD_COUNT; offset += page) {
    const results = await jobs.enqueueMany(
      Array.from(
        { length: Math.min(page, MVCC_JOB_LOAD_COUNT - offset) },
        (_, index) => ({
          kind: "migrate_tenant" as const,
          priority: 0,
          idempotencyKey: `load-${offset + index}`,
          payload: {
            tenantId: `synthetic-load-${offset + index}`,
            targetVersion: 2,
          },
        }),
      ),
      signal,
    );
    for (const result of results) {
      assert(result.kind !== "capacity_exhausted");
      assert.equal(result.kind, "enqueued");
      ids.push(result.jobId);
    }
  }
  return ids;
}

async function drainWorker(
  control: ControlDb,
  clock: r<MvccClock>,
  logger: r<ReturnType<typeof createLogger>>,
  writer: number,
  signal: AbortSignal,
) {
  const jobs = createMvccJobLifecycle(control, clock, logger, writer + 1);
  const owner = `load-writer-${writer}`;
  const intervals: Interval[] = [];
  let maxLeased = 0;
  while (true) {
    const job = await jobs.claim(
      { kinds: ["migrate_tenant"], owner, leaseMs: MVCC_COMPAT_LEASE_MS },
      signal,
    );
    if (job === null) break;
    assert.equal(job.lease_owner, owner);
    assert(job.lease_expires_at !== null);
    const startedAt = clock.now();
    assert(startedAt < job.lease_expires_at);
    const active = await control.db
      .selectFrom("jobs")
      .select((builder) => builder.fn.countAll<number>().as("count"))
      .where("kind", "=", "migrate_tenant")
      .where("state", "=", "leased")
      .executeTakeFirstOrThrow();
    assert(active.count <= MVCC_JOB_LIMITS.migrationConcurrency);
    maxLeased = Math.max(maxLeased, active.count);
    const result = await createMvccJobLease(jobs, job, owner, signal).complete(
      usageEffect(control, job, clock),
    );
    assert.deepEqual(result, { kind: "ok" });
    intervals.push({
      jobId: job.id,
      owner,
      leaseGeneration: job.lease_generation,
      startedAt,
      expiresAt: job.lease_expires_at,
      completedOwner: owner,
      completedGeneration: job.lease_generation,
    });
  }
  return { intervals, maxLeased };
}

async function verifyDrain(
  control: ControlDb,
  ids: readonly string[],
  intervals: r<readonly Interval[]>,
) {
  assert.equal(intervals.length, MVCC_JOB_LOAD_COUNT);
  assert.deepEqual(
    new Set(intervals.map((interval) => interval.jobId)),
    new Set(ids),
  );
  for (const interval of intervals) {
    assert.equal(interval.leaseGeneration, 1);
    assert(interval.startedAt < interval.expiresAt);
    assert.equal(interval.completedOwner, interval.owner);
    assert.equal(interval.completedGeneration, interval.leaseGeneration);
  }
  const jobs = await control.db
    .selectFrom("jobs")
    .select(["id", "state", "attempt", "lease_generation"])
    .execute();
  assert.equal(jobs.length, MVCC_JOB_LOAD_COUNT);
  assert.deepEqual(new Set(jobs.map((job) => job.id)), new Set(ids));
  for (const job of jobs)
    assert.deepEqual(
      {
        state: job.state,
        attempt: job.attempt,
        generation: job.lease_generation,
      },
      { state: "succeeded", attempt: 1, generation: 1 },
    );
  const ledger = await control.db
    .selectFrom("usage_ledger")
    .select(["job_id", "attempt", "task"])
    .execute();
  assert.equal(ledger.length, MVCC_JOB_LOAD_COUNT);
  assert.deepEqual(new Set(ledger.map((row) => row.job_id)), new Set(ids));
  for (const row of ledger)
    assert.deepEqual(
      { attempt: row.attempt, task: row.task },
      { attempt: 1, task: "extract_window" },
    );
  assert.equal(
    (await control.db.selectFrom("job_lease_guards").selectAll().execute())
      .length,
    0,
  );
}

export async function runMvccJobLoad(
  control: ControlDb,
  peers: readonly ControlDb[],
  clock: r<MvccClock>,
  logger: r<ReturnType<typeof createLogger>>,
  signal: AbortSignal,
) {
  const ids = await seedMigrationLoad(control, clock, logger, signal);
  const workers = await settleConcurrent(
    peers.map((peer, writer) =>
      drainWorker(peer, clock, logger, writer, signal),
    ),
  );
  const intervals = workers.flatMap((worker) => worker.intervals);
  await verifyDrain(control, ids, intervals);
  return {
    writers: peers.length,
    claims: intervals.length,
    completions: intervals.length,
    maxLeased: Math.max(...workers.map((worker) => worker.maxLeased)),
    tenantShape: "distinct_synthetic_tenants",
  };
}

async function verifyRecoveredJob(active: ControlDb, held: r<Job>) {
  const saved = await active.db
    .selectFrom("jobs")
    .select(["state", "attempt", "lease_generation"])
    .where("id", "=", held.id)
    .executeTakeFirstOrThrow();
  assert.deepEqual(saved, {
    state: "succeeded",
    attempt: 2,
    lease_generation: 2,
  });
  assert.deepEqual(
    await active.db
      .selectFrom("usage_ledger")
      .select(["job_id", "attempt"])
      .execute(),
    [{ job_id: held.id, attempt: 2 }],
  );
  assert.equal(
    (await active.db.selectFrom("job_lease_guards").selectAll().execute())
      .length,
    0,
  );
  return {
    recovered: 1,
    attempt: saved.attempt,
    generation: saved.lease_generation,
    evidence: "abandoned_connection",
  };
}

export async function runMvccJobAbandon(
  active: ControlDb,
  abandoned: ControlDb,
  clock: r<MvccClock>,
  fixture: r<MvccFixtures>,
  logger: r<ReturnType<typeof createLogger>>,
  signal: AbortSignal,
) {
  let close: Promise<void> | undefined;
  try {
    const jobs = createMvccJobLifecycle(active, clock, logger);
    const oldJobs = createMvccJobLifecycle(abandoned, clock, logger);
    const tenantId = fixture.users[0]!.userId;
    const enqueued = await jobs.enqueue(
      {
        kind: "migrate_tenant",
        priority: 0,
        idempotencyKey: "abandoned-connection",
        payload: { tenantId, targetVersion: 2 },
      },
      signal,
    );
    assert(enqueued.kind === "enqueued");
    const held = await oldJobs.claim(
      {
        kinds: ["migrate_tenant"],
        owner: "abandoned-owner",
        leaseMs: MVCC_COMPAT_LEASE_MS,
      },
      signal,
    );
    assert(held !== null && held.lease_expires_at !== null);
    assert.equal(held.id, enqueued.jobId);
    assert(clock.now() < held.lease_expires_at);
    close = abandoned.close();
    await close;
    clock.set(held.lease_expires_at);
    const reaped = await jobs.reap(clock.now(), signal);
    assert.equal(reaped.total, 1);
    assert.equal(reaped.requeued, 1);
    assert.equal(reaped.failedFinal, 0);
    const replacement = await jobs.claim(
      {
        kinds: ["migrate_tenant"],
        owner: "replacement-owner",
        leaseMs: MVCC_COMPAT_LEASE_MS,
      },
      signal,
    );
    assert(replacement !== null);
    assert.equal(replacement.id, held.id);
    assert.equal(replacement.lease_generation, held.lease_generation + 1);
    assert.deepEqual(
      await createMvccJobLease(
        jobs,
        replacement,
        "replacement-owner",
        signal,
      ).complete(usageEffect(active, replacement, clock)),
      { kind: "ok" },
    );
    const before = await groupEpoch(active, fixture.groupId);
    assert.deepEqual(
      await createMvccJobLease(jobs, held, "abandoned-owner", signal).complete([
        ...usageEffect(active, held, clock),
        ...groupEffect(active, fixture.groupId),
      ]),
      { kind: "lost" },
    );
    assert.equal(await groupEpoch(active, fixture.groupId), before);
    return await verifyRecoveredJob(active, held);
  } finally {
    await (close ?? abandoned.close());
  }
}
