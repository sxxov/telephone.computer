import { migrateControlDb } from "@server/common/control-db/migrate";
import { createKindRegistry, JOB_CLASSES } from "@server/common/jobs/kinds";
import { createJobLifecycle } from "@server/common/jobs/lifecycle";
import { createLogger } from "@server/common/platform/logger";
import { createManualClock } from "./clock";
import { makeControlDb, seedControlDb } from "./control-db-fixture";

export function makeJobRegistry(maxAttempts = 3, leaseMs = 100) {
  return createKindRegistry(
    Object.fromEntries(
      Object.keys(JOB_CLASSES).map((kind) => [kind, { maxAttempts, leaseMs }]),
    ),
  );
}

export function createSeededJobRandom(seed = 1) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export async function makeJobFixture(
  options: r<{
    maxAttempts?: number;
    maxQueuedJobs?: number;
    reapBatchSize?: number;
    random?: () => number;
    onEnqueued?: () => void;
    onLog?: (line: string) => void;
  }> = {},
) {
  const fixture = await makeControlDb();
  try {
    await migrateControlDb(fixture.control.db);
    await seedControlDb(fixture.control);
    const clock = createManualClock(1000);
    const registry = makeJobRegistry(options.maxAttempts);
    const signal = new AbortController().signal;
    const logger =
      options.onLog === undefined
        ? fixture.logger
        : createLogger({
            service: "api",
            strict: true,
            sink: (line: string) => {
              fixture.lines.push(line);
              options.onLog?.(line);
            },
          });
    const jobs = createJobLifecycle(
      fixture.control,
      registry,
      {
        limits: {
          maxQueuedJobs: options.maxQueuedJobs ?? 5000,
          reapBatchSize: options.reapBatchSize ?? 100,
          retryBaseMs: 5,
          retryMaxMs: 100,
          claimOffsetMax: 0,
          enqueueBatchSize: 100,
          migrationConcurrency: 8,
        },
        random: options.random ?? createSeededJobRandom(),
        ...(options.onEnqueued === undefined
          ? {}
          : { onEnqueued: options.onEnqueued }),
      },
      clock,
      logger,
    );
    return { ...fixture, logger, clock, registry, signal, jobs };
  } catch (error) {
    await fixture.cleanup();
    throw error;
  }
}
