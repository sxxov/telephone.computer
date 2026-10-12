import type { ControlDb } from "@server/common/control-db/client";
import { isBusy } from "@server/common/platform/sqlite";
import type { createLogger } from "@server/common/platform/logger";
import { createSeededJobRandom } from "../../tests/support/job-fixture";
import {
  createMvccJobLifecycle,
  enqueueMvccJobs,
  settleConcurrent,
  type MvccClock,
} from "./fixtures";
import {
  MVCC_CLAIMS_PER_WRITER,
  MVCC_CLAIM_LEASE_MS,
  MVCC_CONTROL_JOB_KIND,
  MVCC_SEED,
} from "./limits";
import { describeError } from "./report";

export type WriteMetrics = {
  attempts: number;
  conflicts: number;
  backoffMs: number;
};
type RetryOptions = NonNullable<Parameters<ControlDb["withWriteRetry"]>[2]>;
type JobLifecycle = ReturnType<typeof createMvccJobLifecycle>;
type ClaimMetrics = {
  ids: Set<string>;
  latencies: number[];
  failedClaims: number;
  errors: ReturnType<typeof describeError>[];
};

export function measureControlWrites(
  control: ControlDb,
  counters: wr<WriteMetrics>,
  seed: number,
): ControlDb {
  const random = createSeededJobRandom(seed);
  return {
    get db() {
      return control.db;
    },
    run: control.run.bind(control),
    batch: control.batch.bind(control),
    close: control.close.bind(control),
    withWriteRetry<T>(
      work: r<() => Promise<T>>,
      signal: AbortSignal,
      options: r<RetryOptions> = {},
    ) {
      return control.withWriteRetry(
        async () => {
          counters.attempts++;
          try {
            return await work();
          } catch (error) {
            if (isBusy(error)) counters.conflicts++;
            throw error;
          }
        },
        signal,
        {
          ...options,
          random: options.random ?? random,
          sleep: async (ms: number, pending: r<AbortSignal>) => {
            pending.throwIfAborted();
            counters.backoffMs += ms;
            await new Promise<void>((resolve: r<() => void>) => {
              setImmediate(resolve);
            });
            pending.throwIfAborted();
          },
        },
      );
    },
  };
}

async function claimWriter(
  jobs: r<JobLifecycle>,
  writer: number,
  seeded: ReadonlySet<string>,
  metrics: wr<ClaimMetrics>,
  signal: AbortSignal,
) {
  for (let index = 0; index < MVCC_CLAIMS_PER_WRITER; index++) {
    signal.throwIfAborted();
    const started = performance.now();
    try {
      const job = await jobs.claim(
        {
          kinds: [MVCC_CONTROL_JOB_KIND],
          owner: `mvcc-writer-${writer}`,
          leaseMs: MVCC_CLAIM_LEASE_MS,
        },
        signal,
      );
      if (job === null)
        throw new Error(
          "Benchmark queue emptied before claim coverage was complete",
        );
      if (!seeded.has(job.id))
        throw new Error("Benchmark claimed a job outside its seeded workload");
      if (metrics.ids.has(job.id))
        throw new Error("Benchmark granted the same job to two claims");
      metrics.ids.add(job.id);
    } catch (error) {
      metrics.failedClaims++;
      metrics.errors.push(describeError(error));
      if (signal.aborted) throw error;
    } finally {
      metrics.latencies.push(performance.now() - started);
    }
  }
}

function summarize(
  counters: r<readonly WriteMetrics[]>,
  metrics: r<ClaimMetrics>,
  writers: number,
  jobs: number,
  durationMs: number,
) {
  const latencies = [...metrics.latencies].sort((left, right) => left - right);
  const writeAttempts = counters.reduce(
    (total, counter) => total + counter.attempts,
    0,
  );
  const conflicts = counters.reduce(
    (total, counter) => total + counter.conflicts,
    0,
  );
  return {
    writers,
    jobs,
    claims: metrics.ids.size,
    failedClaims: metrics.failedClaims,
    coverage: metrics.ids.size / jobs,
    writeAttempts,
    conflicts,
    conflictRate: writeAttempts === 0 ? null : conflicts / writeAttempts,
    requestedBackoffMs: counters.reduce(
      (total, counter) => total + counter.backoffMs,
      0,
    ),
    retryWaitMode: "injected_event_loop_yield",
    claimsPerSecond: (metrics.ids.size * 1000) / durationMs,
    durationMs,
    latencyP50Ms: latencies[Math.ceil(latencies.length * 0.5) - 1]!,
    latencyP95Ms: latencies[Math.ceil(latencies.length * 0.95) - 1]!,
    errors: metrics.errors,
  };
}

export async function benchmarkClaims(
  controls: readonly ControlDb[],
  tenantId: string,
  clock: r<MvccClock>,
  logger: r<ReturnType<typeof createLogger>>,
  signal: AbortSignal,
) {
  if (controls.length === 0)
    throw new RangeError("Benchmark requires independent connections");
  const counters = controls.map(() => ({
    attempts: 0,
    conflicts: 0,
    backoffMs: 0,
  }));
  const jobs = controls.map((control, index) =>
    createMvccJobLifecycle(
      measureControlWrites(control, counters[index]!, MVCC_SEED + index),
      clock,
      logger,
      MVCC_SEED + index,
    ),
  );
  const count = controls.length * MVCC_CLAIMS_PER_WRITER;
  const seeded = new Set(
    await enqueueMvccJobs(jobs[0]!, tenantId, count, "mvcc-benchmark", signal),
  );
  for (const counter of counters) {
    counter.attempts = 0;
    counter.conflicts = 0;
    counter.backoffMs = 0;
  }
  const metrics: ClaimMetrics = {
    ids: new Set(),
    latencies: [],
    failedClaims: 0,
    errors: [],
  };
  const started = performance.now();
  await settleConcurrent(
    jobs.map((lifecycle, index) =>
      claimWriter(lifecycle, index, seeded, metrics, signal),
    ),
  );
  const durationMs = performance.now() - started;
  signal.throwIfAborted();
  const leased = await controls[0]!.db
    .selectFrom("jobs")
    .select("id")
    .where("state", "=", "leased")
    .execute();
  if (
    leased.length !== metrics.ids.size ||
    leased.some((job) => !metrics.ids.has(job.id))
  )
    throw new Error("Benchmark claim results differ from database authority");
  return summarize(counters, metrics, controls.length, count, durationMs);
}
