import { openControlDb } from "@server/common/control-db/client";
import { createJobQueries } from "@server/common/control-db/queries/jobs";
import {
  createKindRegistry,
  JOB_CLASSES,
  type ControlKind,
} from "@server/common/jobs/kinds";
import { createJobLifecycle } from "@server/common/jobs/lifecycle";
import { systemClock } from "@server/common/platform/clock";
import { loadEnv } from "@server/common/platform/env";
import { AppError, errorFields } from "@server/common/platform/errors";
import { uuidv7 } from "@server/common/platform/ids";
import { createLogger } from "@server/common/platform/logger";
import { createRegistry } from "@server/common/platform/metrics";
import { sql } from "kysely";
import { createApp } from "./app";
import { Env } from "./env";
import {
  CONTROL_JOB_CONCURRENCY,
  CONTROL_JOB_LEASE_MS,
  JOB_CLAIM_MAX_OFFSET,
  JOB_FAIL_BASE_MS,
  JOB_FAIL_MAX_MS,
  JOB_MAX_ATTEMPTS,
  JOB_REAP_BATCH_SIZE,
  JOB_SWEEP_MS,
  MAX_QUEUED_JOBS,
  WORKER_JOB_LEASE_MS,
} from "./limits";
import {
  startControlJobs,
  type ControlHandler,
} from "./schedulers/control-jobs";
import { startReaper } from "./schedulers/reaper";
import { startJobTicks } from "./schedulers/ticks";
import { startServers } from "./server";

const logger = createLogger({ service: "api" });
let control: Awaited<ReturnType<typeof openControlDb>> | undefined;
let stopJobs: (() => Promise<void>) | undefined;

try {
  const env = loadEnv(Env);
  const db = await openControlDb({
    url: env.CONTROL_DB_URL,
    ...(env.CONTROL_DB_AUTH_TOKEN === undefined
      ? {}
      : { authToken: env.CONTROL_DB_AUTH_TOKEN }),
    logger,
  });
  control = db;
  const registry = createRegistry();
  const kindRegistry = createKindRegistry(
    Object.fromEntries(
      Object.entries(JOB_CLASSES).map(([kind, jobClass]) => [
        kind,
        {
          maxAttempts: JOB_MAX_ATTEMPTS,
          leaseMs:
            jobClass === "control" ? CONTROL_JOB_LEASE_MS : WORKER_JOB_LEASE_MS,
        },
      ]),
    ),
  );
  const jobsSignal = new AbortController();
  const enqueued = new EventTarget();
  const jobs = createJobLifecycle(
    db,
    kindRegistry,
    {
      limits: {
        maxQueuedJobs: MAX_QUEUED_JOBS,
        reapBatchSize: JOB_REAP_BATCH_SIZE,
        retryBaseMs: JOB_FAIL_BASE_MS,
        retryMaxMs: JOB_FAIL_MAX_MS,
        claimOffsetMax: JOB_CLAIM_MAX_OFFSET,
      },
      random: Math.random,
      onEnqueued: () => {
        enqueued.dispatchEvent(new Event("enqueued"));
      },
    },
    systemClock,
    logger,
  );
  const ticks = startJobTicks(JOB_SWEEP_MS, jobsSignal.signal);
  const runner = startControlJobs({
    jobs,
    handlers: new Map<ControlKind, ControlHandler>(),
    owner: uuidv7(),
    concurrency: CONTROL_JOB_CONCURRENCY,
    leaseMs: CONTROL_JOB_LEASE_MS,
    clock: systemClock,
    ticks: ticks.events,
    enqueued,
    signal: jobsSignal.signal,
    logger,
  });
  const reaper = startReaper({
    jobs,
    statistics: createJobQueries(db).statistics,
    clock: systemClock,
    registry,
    ticks: ticks.events,
    signal: jobsSignal.signal,
    logger,
  });
  const shutdownJobs = async () => {
    ticks.stop();
    jobsSignal.abort(new AppError("shutdown", {}));
    const results = await Promise.allSettled([runner.stop(), reaper.stop()]);
    for (const result of results) {
      if (result.status === "rejected")
        throw new AppError("shutdown_failed", { cause: result.reason });
    }
  };
  stopJobs = shutdownJobs;
  const app = createApp({
    env,
    logger,
    registry,
    readinessChecks: [
      {
        name: "control_db",
        run: async (signal: AbortSignal) => {
          signal.throwIfAborted();
          await sql`SELECT 1`.execute(db.db);
          signal.throwIfAborted();
        },
      },
    ],
  });
  const servers = startServers(app, env);
  process.once("SIGTERM", () => {
    void Promise.allSettled([servers.shutdown(), shutdownJobs()])
      .then(async (results) => {
        await db.close();
        for (const result of results) {
          if (result.status === "rejected")
            throw new AppError("shutdown_failed", { cause: result.reason });
        }
      })
      .then(
        () => process.exit(0),
        (error: unknown) => {
          logger.error("api.shutdown_failed", errorFields(error));
          process.exit(1);
        },
      );
  });
} catch (error) {
  logger.error("api.startup_failed", errorFields(error));
  process.exitCode = 1;
  if (stopJobs) {
    try {
      await stopJobs();
    } catch (stopError) {
      logger.error("api.shutdown_failed", errorFields(stopError));
    }
  }
  if (control) {
    try {
      await control.close();
    } catch (closeError) {
      logger.error("api.shutdown_failed", errorFields(closeError));
    }
  }
}
