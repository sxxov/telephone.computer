import assert from "node:assert/strict";
import type { ControlDb } from "@server/common/control-db/client";
import { processDevices } from "./remote-process-devices";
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
  MVCC_CLAIMS_PER_WRITER,
  MVCC_COMPAT_BATCHES_PER_WRITER,
  MVCC_UPLOAD_RACE_CHATS,
  MVCC_SEED,
} from "./limits";
import { measureControlWrites } from "./write-metrics";
import {
  withRemoteProcesses,
  type RemoteConnection,
  type RemotePeers,
  type RemoteLease,
} from "./remote-process-runner";
import {
  processJobLoad,
  processJobRace,
  processJobRecovery,
} from "./remote-process-jobs";
import { processUploadIntervals } from "./remote-process-upload";

type Workload = {
  name: string;
  chatCount: number;
  run: (
    peers: RemotePeers,
    control: ControlDb,
    fixture: r<MvccFixtures>,
    clock: r<MvccClock>,
    logger: r<ReturnType<typeof createLogger>>,
    signal: AbortSignal,
  ) => Promise<unknown>;
};

async function processBatch(
  peers: RemotePeers,
  control: ControlDb,
  fixture: r<MvccFixtures>,
  clock: r<MvccClock>,
) {
  const before = await groupEpoch(control, fixture.groupId);
  const replies = await settleConcurrent(
    peers.map((peer, writer) =>
      peer.request(
        {
          kind: "batch",
          writer,
          tenantId: `compat-writer-${writer}`,
          groupId: fixture.groupId,
        },
        clock.now(),
      ),
    ),
  );
  for (const reply of replies)
    assert.deepEqual(reply.result, {
      kind: "batch",
      writes: MVCC_COMPAT_BATCHES_PER_WRITER,
    });
  const independent = MVCC_COMPAT_BATCHES_PER_WRITER / 2;
  assert.equal(
    await groupEpoch(control, fixture.groupId),
    before + peers.length * independent,
  );
  const rows = await control.db
    .selectFrom("pilot_grants")
    .select(["id", "tenant_id", "issued_at", "consumed_group_id"])
    .where("id", "like", "process-%")
    .orderBy("id")
    .execute();
  const expected = peers
    .flatMap((_, writer) =>
      Array.from({ length: independent }, (_, index) => ({
        id: `process-${writer}-${index * 2 + 1}`,
        tenant_id: `compat-writer-${writer}`,
        issued_at: index * 2 + 1,
        consumed_group_id: null,
      })),
    )
    .sort((left, right) => left.id.localeCompare(right.id));
  assert.deepEqual(rows, expected);
  return {
    writers: peers.length,
    batches: peers.length * MVCC_COMPAT_BATCHES_PER_WRITER,
    sharedUpdates: peers.length * independent,
    independentRows: rows.length,
  };
}

async function processBenchmark(
  peers: RemotePeers,
  control: ControlDb,
  fixture: r<MvccFixtures>,
  clock: r<MvccClock>,
  logger: r<ReturnType<typeof createLogger>>,
  signal: AbortSignal,
) {
  const count = peers.length * MVCC_CLAIMS_PER_WRITER;
  const jobs = createMvccJobLifecycle(control, clock, logger);
  const ids = await enqueueMvccJobs(
    jobs,
    fixture.users[0]!.userId,
    count,
    "hosted-benchmark",
    signal,
  );
  const started = performance.now();
  const replies = await settleConcurrent(
    peers.map((peer, writer) =>
      peer.request({ kind: "benchmark", writer }, clock.now()),
    ),
  );
  const durationMs = performance.now() - started;
  const leases: RemoteLease[] = [];
  for (const reply of replies) {
    assert(reply.result.kind === "benchmark");
    assert.equal(reply.result.leases.length, MVCC_CLAIMS_PER_WRITER);
    leases.push(...reply.result.leases);
  }
  assert.equal(leases.length, count);
  assert.deepEqual(new Set(leases.map((lease) => lease.id)), new Set(ids));
  const persisted = await control.db
    .selectFrom("jobs")
    .select(["id", "state", "lease_owner", "lease_generation", "attempt"])
    .execute();
  assert.equal(persisted.length, count);
  for (const lease of leases) {
    assert.equal(lease.generation, 1);
    assert.equal(lease.attempt, 1);
    assert(lease.expiresAt > clock.now());
    const row = persisted.find((job) => job.id === lease.id);
    assert.deepEqual(row, {
      id: lease.id,
      state: "leased",
      lease_owner: lease.owner,
      lease_generation: lease.generation,
      attempt: lease.attempt,
    });
  }
  const attempts = replies.reduce((sum, reply) => sum + reply.attempts, 0);
  const conflicts = replies.reduce((sum, reply) => sum + reply.conflicts, 0);
  assert(attempts >= count);
  return {
    writers: peers.length,
    jobs: count,
    claims: leases.length,
    failedClaims: 0,
    coverage: leases.length / count,
    writeAttempts: attempts,
    conflicts,
    conflictRate: conflicts / attempts,
    requestedBackoffMs: replies.reduce(
      (sum, reply) => sum + reply.requestedBackoffMs,
      0,
    ),
    retryWaitMode: "injected_event_loop_yield",
    claimsPerSecond: (count * 1000) / durationMs,
    durationMs,
  };
}

const workloads: readonly Workload[] = [
  {
    name: "process_batch",
    chatCount: 2,
    run: (peers, control, fixture, clock) =>
      processBatch(peers, control, fixture, clock),
  },
  {
    name: "process_devices",
    chatCount: 2,
    run: (peers, control, fixture, clock, _logger, signal) =>
      processDevices(peers, control, fixture, clock, signal),
  },
  { name: "process_job_race", chatCount: 2, run: processJobRace },
  { name: "process_benchmark", chatCount: 2, run: processBenchmark },
  {
    name: "process_job_load",
    chatCount: 2,
    run: (peers, control, _fixture, clock, logger, signal) =>
      processJobLoad(peers, control, clock, logger, signal),
  },
  { name: "process_job_recovery", chatCount: 2, run: processJobRecovery },
  {
    name: "process_upload_intervals",
    chatCount: MVCC_UPLOAD_RACE_CHATS,
    run: (peers, control, fixture, clock) =>
      processUploadIntervals(peers, control, fixture, clock),
  },
];

export const remoteProcessCases = workloads.map((workload) => ({
  name: workload.name,
  chatCount: workload.chatCount,
  run: (
    connection: r<RemoteConnection>,
    control: ControlDb,
    fixture: r<MvccFixtures>,
    clock: r<MvccClock>,
    logger: r<ReturnType<typeof createLogger>>,
    writers: number,
    signal: AbortSignal,
  ) => {
    const counters = { attempts: 0, conflicts: 0, backoffMs: 0 };
    const measured = measureControlWrites(control, counters, MVCC_SEED);
    return withRemoteProcesses(
      connection,
      writers,
      clock.now(),
      signal,
      (peers, childSignal) =>
        workload.run(peers, measured, fixture, clock, logger, childSignal),
    );
  },
}));
