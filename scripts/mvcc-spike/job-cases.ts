import assert from "node:assert/strict";
import type { ControlDb } from "@server/common/control-db/client";
import type { createLogger } from "@server/common/platform/logger";
import {
  createMvccJobLifecycle,
  createMvccJobLease,
  enqueueMvccJobs,
  groupEpoch,
  groupEffect,
  settleConcurrent,
  type MvccClock,
  type MvccFixtures,
} from "./fixtures";
import { MVCC_COMPAT_LEASE_MS, MVCC_CONTROL_JOB_KIND } from "./limits";

export async function runMvccJobCommit(
  control: ControlDb,
  clock: r<MvccClock>,
  fixture: r<MvccFixtures>,
  logger: r<ReturnType<typeof createLogger>>,
  signal: AbortSignal,
) {
  const jobs = createMvccJobLifecycle(control, clock, logger);
  const tenantId = fixture.users[0]!.userId;
  await jobs.enqueue(
    {
      kind: "provision_tenant",
      tenantId,
      priority: 0,
      idempotencyKey: "compat-transitions",
      payload: { tenantId },
    },
    signal,
  );
  const first = await jobs.claim(
    {
      owner: "compat-owner",
      kinds: ["provision_tenant"],
      leaseMs: MVCC_COMPAT_LEASE_MS,
    },
    signal,
  );
  assert(first !== null);
  const lease = createMvccJobLease(jobs, first, "compat-owner", signal);
  const before = await groupEpoch(control, fixture.groupId);
  const effects = () => groupEffect(control, fixture.groupId);
  assert.deepEqual(await lease.heartbeat(), { kind: "ok" });
  assert.deepEqual(await lease.checkpoint(effects()), { kind: "ok" });
  assert.deepEqual(await lease.complete(effects()), { kind: "ok" });
  assert.deepEqual(await lease.complete(effects()), { kind: "lost" });
  const saved = await control.db
    .selectFrom("jobs")
    .selectAll()
    .where("id", "=", first.id)
    .executeTakeFirstOrThrow();
  assert.equal(saved.state, "succeeded");
  assert.deepEqual(JSON.parse(saved.progress), { createDispatched: true });
  assert.equal(await groupEpoch(control, fixture.groupId), before + 2);
  return { claims: 1, checkpoints: 1, completions: 1 };
}

export async function runMvccJobRecovery(
  control: ControlDb,
  clock: r<MvccClock>,
  fixture: r<MvccFixtures>,
  logger: r<ReturnType<typeof createLogger>>,
  signal: AbortSignal,
) {
  const jobs = createMvccJobLifecycle(control, clock, logger);
  const tenantId = fixture.users[0]!.userId;
  const claimInput = {
    kinds: ["provision_tenant"],
    leaseMs: MVCC_COMPAT_LEASE_MS,
  } as const;
  const before = await groupEpoch(control, fixture.groupId);
  await jobs.enqueue(
    {
      kind: "provision_tenant",
      tenantId,
      priority: 0,
      idempotencyKey: "compat-reaper",
      payload: { tenantId },
    },
    signal,
  );
  const retry = await jobs.claim(
    { ...claimInput, owner: "compat-owner" },
    signal,
  );
  assert(retry !== null);
  assert.deepEqual(
    await createMvccJobLease(jobs, retry, "compat-owner", signal).fail(true),
    { kind: "ok" },
  );
  const queued = await control.db
    .selectFrom("jobs")
    .selectAll()
    .where("id", "=", retry.id)
    .executeTakeFirstOrThrow();
  assert.equal(queued.state, "queued");
  clock.set(queued.run_after);
  const reclaimed = await jobs.claim(
    { ...claimInput, owner: "compat-retry" },
    signal,
  );
  assert(reclaimed !== null);
  assert.equal(reclaimed.id, retry.id);
  const stale = createMvccJobLease(jobs, reclaimed, "compat-retry", signal);
  clock.advance(MVCC_COMPAT_LEASE_MS);
  const reaped = await jobs.reap(clock.now(), signal);
  assert.equal(reaped.requeued, 1);
  assert.deepEqual(
    await stale.checkpoint(groupEffect(control, fixture.groupId)),
    { kind: "lost" },
  );
  assert.equal(await groupEpoch(control, fixture.groupId), before);
  const final = await jobs.claim(
    { ...claimInput, owner: "compat-final" },
    signal,
  );
  assert(final !== null);
  assert.equal(final.id, retry.id);
  assert.equal(final.lease_generation, reclaimed.lease_generation + 1);
  assert.deepEqual(
    await createMvccJobLease(jobs, final, "compat-final", signal).fail(false),
    { kind: "ok" },
  );
  const finalRow = await control.db
    .selectFrom("jobs")
    .select("state")
    .where("id", "=", final.id)
    .executeTakeFirstOrThrow();
  assert.equal(finalRow.state, "failed_final");
  assert.equal(
    (await control.db.selectFrom("job_lease_guards").selectAll().execute())
      .length,
    0,
  );
  return { claims: 3, requeued: reaped.requeued };
}

export async function runMvccJobRace(
  control: ControlDb,
  peers: readonly ControlDb[],
  clock: r<MvccClock>,
  fixture: r<MvccFixtures>,
  logger: r<ReturnType<typeof createLogger>>,
  signal: AbortSignal,
) {
  const jobs = peers.map((peer, index) =>
    createMvccJobLifecycle(peer, clock, logger, index + 1),
  );
  const seeder = createMvccJobLifecycle(control, clock, logger);
  const claimInput = {
    kinds: [MVCC_CONTROL_JOB_KIND],
    leaseMs: MVCC_COMPAT_LEASE_MS,
  } as const;
  const [id] = await enqueueMvccJobs(
    seeder,
    fixture.users[0]!.userId,
    1,
    "compat-one-claim",
    signal,
  );
  const claims = await settleConcurrent(
    jobs.map((job, index) =>
      job.claim({ ...claimInput, owner: `compat-writer-${index}` }, signal),
    ),
  );
  const index = claims.findIndex((claim) => claim !== null);
  assert.equal(claims.filter((claim) => claim !== null).length, 1);
  const claimed = claims[index]!;
  assert(claimed !== null);
  assert.equal(claimed.id, id);
  const before = await groupEpoch(control, fixture.groupId);
  const completed = await settleConcurrent(
    jobs.map((job, peerIndex) =>
      createMvccJobLease(
        job,
        claimed,
        `compat-writer-${index}`,
        signal,
      ).complete(groupEffect(peers[peerIndex]!, fixture.groupId)),
    ),
  );
  assert.equal(completed.filter((result) => result.kind === "ok").length, 1);
  assert.equal(
    completed.filter((result) => result.kind === "lost").length,
    peers.length - 1,
  );
  assert.equal(await groupEpoch(control, fixture.groupId), before + 1);
  const ids = await enqueueMvccJobs(
    seeder,
    fixture.users[0]!.userId,
    peers.length,
    "compat-many-claims",
    signal,
  );
  const distinct = await settleConcurrent(
    jobs.map((job, writer) =>
      job.claim({ ...claimInput, owner: `compat-many-${writer}` }, signal),
    ),
  );
  assert.equal(distinct.filter((claim) => claim !== null).length, peers.length);
  assert.deepEqual(new Set(distinct.map((claim) => claim?.id)), new Set(ids));
  assert.equal(
    (await control.db.selectFrom("job_lease_guards").selectAll().execute())
      .length,
    0,
  );
  return { writers: peers.length, claims: peers.length + 1, completions: 1 };
}
