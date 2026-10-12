import assert from "node:assert/strict";
import type { ControlDb } from "@server/common/control-db/client";
import type { createLogger } from "@server/common/platform/logger";
import {
  createMvccJobLifecycle,
  enqueueMvccJobs,
  groupEpoch,
  settleConcurrent,
  type MvccClock,
  type MvccFixtures,
} from "./fixtures";
import {
  MVCC_COMPAT_LEASE_MS,
  MVCC_JOB_LIMITS,
  MVCC_JOB_LOAD_COUNT,
  MVCC_USAGE_MODEL,
} from "./limits";
import type { RemotePeers, RemoteLease } from "./remote-process-runner";

async function verifyJobEffects(
  control: ControlDb,
  ids: readonly string[],
  attempt: number,
  generation: number,
) {
  const jobs = await control.db
    .selectFrom("jobs")
    .select(["id", "state", "attempt", "lease_generation", "tenant_id"])
    .execute();
  assert.equal(jobs.length, ids.length);
  assert.deepEqual(new Set(jobs.map((job) => job.id)), new Set(ids));
  for (const job of jobs)
    assert.deepEqual(
      {
        state: job.state,
        attempt: job.attempt,
        generation: job.lease_generation,
      },
      { state: "succeeded", attempt, generation },
    );
  const ledger = await control.db
    .selectFrom("usage_ledger")
    .select([
      "job_id",
      "attempt",
      "task",
      "tenant_id",
      "model",
      "input_tokens",
      "output_tokens",
      "reasoning_tokens",
      "cached_tokens",
      "cost_micros",
      "usage_known",
      "reserved_cost_micros",
    ])
    .execute();
  assert.equal(ledger.length, ids.length);
  assert.deepEqual(new Set(ledger.map((row) => row.job_id)), new Set(ids));
  for (const row of ledger)
    assert.deepEqual(row, {
      job_id: row.job_id,
      attempt,
      task: "extract_window",
      tenant_id: jobs.find((job) => job.id === row.job_id)!.tenant_id,
      model: MVCC_USAGE_MODEL,
      input_tokens: 0,
      output_tokens: 0,
      reasoning_tokens: 0,
      cached_tokens: 0,
      cost_micros: 0,
      usage_known: 1,
      reserved_cost_micros: 0,
    });
  assert.equal(
    (await control.db.selectFrom("job_lease_guards").selectAll().execute())
      .length,
    0,
  );
}

async function seedLoad(
  control: ControlDb,
  clock: r<MvccClock>,
  logger: r<ReturnType<typeof createLogger>>,
  signal: AbortSignal,
) {
  const jobs = createMvccJobLifecycle(control, clock, logger);
  const ids: string[] = [];
  for (
    let offset = 0;
    offset < MVCC_JOB_LOAD_COUNT;
    offset += MVCC_JOB_LIMITS.enqueueBatchSize
  ) {
    const results = await jobs.enqueueMany(
      Array.from(
        {
          length: Math.min(
            MVCC_JOB_LIMITS.enqueueBatchSize,
            MVCC_JOB_LOAD_COUNT - offset,
          ),
        },
        (_, index) => ({
          kind: "migrate_tenant" as const,
          priority: 0,
          idempotencyKey: `hosted-load-${offset + index}`,
          payload: {
            tenantId: `synthetic-load-${offset + index}`,
            targetVersion: 2,
          },
        }),
      ),
      signal,
    );
    for (const result of results) {
      assert(result.kind === "enqueued");
      ids.push(result.jobId);
    }
  }
  return ids;
}

export async function processJobLoad(
  peers: RemotePeers,
  control: ControlDb,
  clock: r<MvccClock>,
  logger: r<ReturnType<typeof createLogger>>,
  signal: AbortSignal,
) {
  const ids = await seedLoad(control, clock, logger, signal);
  const replies = await settleConcurrent(
    peers.map((peer, writer) =>
      peer.request({ kind: "drain", writer }, clock.now()),
    ),
  );
  const leases: RemoteLease[] = [];
  let maxLeased = 0;
  for (const reply of replies) {
    assert(reply.result.kind === "drain");
    leases.push(...reply.result.leases);
    maxLeased = Math.max(maxLeased, reply.result.maxLeased);
  }
  assert.equal(leases.length, ids.length);
  assert.deepEqual(new Set(leases.map((lease) => lease.id)), new Set(ids));
  for (const lease of leases) {
    assert.equal(lease.generation, 1);
    assert.equal(lease.attempt, 1);
    assert(lease.expiresAt > clock.now());
  }
  assert(maxLeased > 0 && maxLeased <= MVCC_JOB_LIMITS.migrationConcurrency);
  await verifyJobEffects(control, ids, 1, 1);
  return {
    claims: leases.length,
    completions: leases.length,
    maxLeased,
    tenantShape: "distinct_synthetic_tenants",
  };
}

export async function processJobRace(
  peers: RemotePeers,
  control: ControlDb,
  fixture: r<MvccFixtures>,
  clock: r<MvccClock>,
  logger: r<ReturnType<typeof createLogger>>,
  signal: AbortSignal,
) {
  const jobs = createMvccJobLifecycle(control, clock, logger);
  const ids = await enqueueMvccJobs(
    jobs,
    fixture.users[0]!.userId,
    1,
    "hosted-race",
    signal,
  );
  const replies = await settleConcurrent(
    peers.map((peer, writer) =>
      peer.request(
        { kind: "claim", owner: `process-race-${writer}`, migration: false },
        clock.now(),
      ),
    ),
  );
  const leases: RemoteLease[] = [];
  for (const reply of replies) {
    assert(reply.result.kind === "claim");
    if (reply.result.lease !== null) leases.push(reply.result.lease);
  }
  assert.equal(leases.length, 1);
  const lease = leases[0]!;
  assert.equal(lease.id, ids[0]);
  assert.equal(lease.generation, 1);
  assert.equal(lease.attempt, 1);
  const before = await groupEpoch(control, fixture.groupId);
  const completed = await settleConcurrent(
    peers.map((peer) =>
      peer.request(
        { kind: "complete", lease, groupId: fixture.groupId, usage: true },
        clock.now(),
      ),
    ),
  );
  for (const reply of completed) assert(reply.result.kind === "complete");
  assert.equal(
    completed.filter(
      (reply) =>
        reply.result.kind === "complete" && reply.result.outcome === "ok",
    ).length,
    1,
  );
  assert.equal(
    completed.filter(
      (reply) =>
        reply.result.kind === "complete" && reply.result.outcome === "lost",
    ).length,
    peers.length - 1,
  );
  assert.equal(await groupEpoch(control, fixture.groupId), before + 1);
  await verifyJobEffects(control, ids, 1, 1);
  return {
    claims: 1,
    completions: 1,
    fencedCompletions: peers.length - 1,
    effects: 1,
  };
}

export async function processJobRecovery(
  peers: RemotePeers,
  control: ControlDb,
  fixture: r<MvccFixtures>,
  clock: r<MvccClock>,
  logger: r<ReturnType<typeof createLogger>>,
  signal: AbortSignal,
) {
  const jobs = createMvccJobLifecycle(control, clock, logger);
  const enqueued = await jobs.enqueue(
    {
      kind: "migrate_tenant",
      priority: 0,
      idempotencyKey: "hosted-killed-worker",
      payload: { tenantId: fixture.users[0]!.userId, targetVersion: 2 },
    },
    signal,
  );
  assert(enqueued.kind === "enqueued");
  const held = await peers[0]!.request(
    { kind: "claim", owner: "process-abandoned", migration: true },
    clock.now(),
  );
  assert(held.result.kind === "claim" && held.result.lease !== null);
  const old = held.result.lease;
  assert.equal(old.id, enqueued.jobId);
  assert.equal(old.expiresAt, clock.now() + MVCC_COMPAT_LEASE_MS);
  const killed = await peers[0]!.abandon();
  assert.equal(killed.signal, "SIGKILL");
  clock.set(old.expiresAt);
  const reaped = await jobs.reap(clock.now(), signal);
  assert.equal(reaped.total, 1);
  assert.equal(reaped.requeued, 1);
  assert.equal(reaped.failedFinal, 0);
  const replacement = await peers[1]!.request(
    { kind: "claim", owner: "process-replacement", migration: true },
    clock.now(),
  );
  assert(
    replacement.result.kind === "claim" && replacement.result.lease !== null,
  );
  const fresh = replacement.result.lease;
  assert.equal(fresh.id, old.id);
  assert.equal(fresh.generation, old.generation + 1);
  assert.equal(fresh.attempt, old.attempt + 1);
  const completed = await peers[1]!.request(
    { kind: "complete", lease: fresh, groupId: fixture.groupId, usage: true },
    clock.now(),
  );
  assert.deepEqual(completed.result, { kind: "complete", outcome: "ok" });
  const before = await groupEpoch(control, fixture.groupId);
  const stale = await peers[2]!.request(
    { kind: "complete", lease: old, groupId: fixture.groupId, usage: true },
    clock.now(),
  );
  assert.deepEqual(stale.result, { kind: "complete", outcome: "lost" });
  assert.equal(await groupEpoch(control, fixture.groupId), before);
  await verifyJobEffects(control, [old.id], 2, 2);
  return {
    recovered: 1,
    fenced: 1,
    attempt: fresh.attempt,
    generation: fresh.generation,
    killed,
    evidence: "native_SIGKILL_hosted_database",
  };
}
