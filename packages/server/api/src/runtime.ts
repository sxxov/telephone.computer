import {
  openControlDb,
  type ControlDb,
} from "@server/common/control-db/client";
import { createTenantFleetQueries } from "@server/common/control-db/queries/tenant-fleet";
import { createMachineQueries } from "@server/common/control-db/queries/machines";
import { assignmentOrder } from "@server/common/jobs/assignment-order";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import type { Clock } from "@server/common/platform/clock";
import { AppError, errorFields } from "@server/common/platform/errors";
import type { Embedder } from "@server/common/llm/gateway";
import type { createLogger } from "@server/common/platform/logger";
import { createRegistry } from "@server/common/platform/metrics";
import {
  TENANT_POOL_CAPACITY,
  TENANT_TOKEN_RENEW_BEFORE_MS,
  TENANT_DB_BUSY_TIMEOUT_MS,
  TENANT_DB_REQUEST_TIMEOUT_MS,
} from "@server/common/tenant-db/limits";
import type { TenantMigration } from "@server/common/tenant-db/migrate";
import { createTenantPool } from "@server/common/tenant-db/pool";
import type { TenantDbProvider } from "@server/common/tenant-db/provider";
import { sql } from "kysely";
import {
  notificationRelay,
  type NotificationRelay,
} from "./adapters/notification-relay";
import { createApp } from "./app";
import { actorContext } from "./auth/actor";
import { createControlAuth } from "./auth/auth";
import { createAuthEmailJobs } from "./auth/email-jobs";
import type { Env } from "./env";
import type { TenantProvisioning } from "./jobs/provision-tenant";
import { controlHandlers } from "./jobs/control-handlers";
import type { MailSender } from "./mail/smtp";
import type { SentryReporter } from "./sentry";
import {
  GROUP_INVITATION_TTL_MS,
  TENANT_MIGRATION_WAIT_MS,
  UPLOAD_LOCK_TTL_MS,
} from "./limits";
import { createChangesRoutes } from "./routes/changes";
import { createChatsRoutes } from "./routes/chats";
import { createDevicesRoutes } from "./routes/devices";
import { createPushRoutes } from "./routes/push-capability";
import { createGroupsRoutes } from "./routes/groups";
import { createMeRoutes } from "./routes/me";
import { createMemoryRoutes } from "./routes/memory-routes";
import { createUploadLocksRoutes } from "./routes/upload-locks";
import type { TenantPool } from "./commit/tenant";
import { createWorkerRoutes, type WorkerPool } from "./routes/worker-routes";
import {
  createControlRuntime,
  type ControlRuntimePolicy,
} from "./schedulers/control-runtime";
import type { startJobTicks } from "./schedulers/ticks";
import {
  startFleetMigrator,
  type FleetMigrationPolicy,
} from "./schedulers/fleet-migrator";
import type { startServers } from "./server";
import { startMachineManager } from "./schedulers/machine-manager";

class ApiRuntime {
  readonly #db: ControlDb;
  readonly #stopJobs: r<() => Promise<void>>;
  readonly #stopServers: r<() => Promise<void>>;

  constructor(
    db: ControlDb,
    stopJobs: r<() => Promise<void>>,
    stopServers: r<() => Promise<void>>,
  ) {
    this.#db = db;
    this.#stopJobs = stopJobs;
    this.#stopServers = stopServers;
  }

  async shutdown(): Promise<void> {
    const results = await Promise.allSettled([
      this.#stopServers(),
      this.#stopJobs(),
    ]);
    try {
      for (const result of results) {
        if (result.status === "rejected")
          throw new AppError("shutdown_failed", { cause: result.reason });
      }
    } finally {
      await this.#db.close();
    }
  }
}

/** The job lifecycle calls the HTTP routes make: enqueues, and the worker's lease calls. */
type AppJobs = Pick<
  ReturnType<typeof createJobLifecycle>,
  | "enqueue"
  | "prepare"
  | "notifyEnqueued"
  | "claimById"
  | "heartbeat"
  | "checkpoint"
  | "complete"
  | "fail"
  | "lease"
  | "yield"
  | "release"
>;

/**
 * The worker routes' needs beside owner tenant DBs and the embedding commits
 * carry: the machine pool, the lease, and how long a write waits for its
 * tenant's migration.
 */
type WorkerSide = {
  pool: WorkerPool;
  leaseMs: number;
  tenantMigrationWaitMs: number;
};

/** The worker side of the app, when the API runs a machine pool. */
function workerSide(
  pool: r<WorkerPool> | undefined,
  leaseMs: number,
  tenantMigrationWaitMs: number,
): r<WorkerSide> | undefined {
  return pool === undefined
    ? undefined
    : { pool, leaseMs, tenantMigrationWaitMs };
}

/** `/ready` pings the control DB (target §7). */
function controlDbReadiness(db: ControlDb) {
  return {
    name: "control_db",
    run: async (signal: AbortSignal) => {
      signal.throwIfAborted();
      await sql`SELECT 1`.execute(db.db);
      signal.throwIfAborted();
    },
  };
}

/** Group routes' tenant readiness rule and the capacity answer's retry hint. */
type GroupPolicy = {
  requiredSchemaVersion: number;
  capacityRetryAfterSeconds: number;
};

/** Better Auth on the control DB, sending its mail through control jobs. */
function controlAuth(
  env: r<Env>,
  db: ControlDb,
  jobs: r<AppJobs>,
  logger: r<ReturnType<typeof createLogger>>,
) {
  return createControlAuth(
    db,
    { baseURL: env.AUTH_BASE_URL, secret: env.AUTH_SECRET },
    createAuthEmailJobs(db, jobs),
    logger,
  );
}

function createAuthenticatedApp(
  env: r<Env>,
  logger: r<ReturnType<typeof createLogger>>,
  registry: ReturnType<typeof createRegistry>,
  db: ControlDb,
  clock: Clock,
  jobs: r<AppJobs>,
  groupPolicy: r<GroupPolicy>,
  uploadLockTtlMs: number,
  tenants: TenantPool,
  embedder: Embedder,
  worker: r<WorkerSide> | undefined,
  sentry: r<SentryReporter> | undefined,
) {
  const auth = controlAuth(env, db, jobs, logger);
  const app = createApp({
    env,
    logger,
    registry,
    ...(sentry === undefined ? {} : { sentry }),
    readinessChecks: [controlDbReadiness(db)],
  });
  app.public.all("/api/auth/*", (context) => auth.handler(context.req.raw));
  const workerRoutes =
    worker === undefined
      ? undefined
      : createWorkerRoutes(db, clock, logger, jobs, {
          ...worker,
          embedding: embedder.embedding,
          tenants,
          capacityRetryAfterSeconds: groupPolicy.capacityRetryAfterSeconds,
          requiredSchemaVersion: groupPolicy.requiredSchemaVersion,
          registry,
        });
  // The job stream carries only its ticket, so it is mounted before the session middleware.
  if (workerRoutes !== undefined)
    app.public.route("/v2/jobs", workerRoutes.stream);
  app.public.use("/v2/*", actorContext(auth.getSession, db, clock));
  app.public.route("/v2", createMeRoutes());
  app.public.route("/v2", createChangesRoutes(db, logger, registry));
  app.public.route("/v2/devices", createDevicesRoutes(db, clock, logger));
  app.public.route("/v2/devices", createPushRoutes(env, clock, logger));
  app.public.route("/v2/chats", createChatsRoutes(db, clock, logger));
  app.public.route(
    "/v2/chats",
    createUploadLocksRoutes(db, clock, logger, uploadLockTtlMs),
  );
  app.public.route(
    "/v2/groups",
    createGroupsRoutes(
      db,
      clock,
      logger,
      {
        invitationTtlMs: GROUP_INVITATION_TTL_MS,
        ...groupPolicy,
      },
      jobs,
    ),
  );
  app.public.route(
    "/v2",
    createMemoryRoutes(db, tenants, embedder, clock, logger, groupPolicy),
  );
  if (workerRoutes !== undefined) {
    app.public.route("/v2/chats", workerRoutes.windows);
    app.public.route("/v2/chats", workerRoutes.sourceStatus);
    app.public.route("/v2/chats", workerRoutes.sourceChanges);
    app.public.route("/v2/chats", workerRoutes.history);
    app.public.route("/v2/history-runs", workerRoutes.historyRuns);
    app.public.route("/v2/groups", workerRoutes.suggestions);
    app.public.route("/v2/suggestions", workerRoutes.refine);
    app.public.route("/v2/jobs", workerRoutes.tickets);
    app.private.route("/internal/v2/jobs", workerRoutes.private);
  }
  return app;
}

export type ApiJobOptions = {
  logger: ReturnType<typeof createLogger>;
  sendMail: MailSender;
  startTicks: typeof startJobTicks;
  policy: ControlRuntimePolicy;
  provider: TenantDbProvider;
  provisioning: TenantProvisioning;
  migrations: readonly TenantMigration[];
  range: { oldestSchema: number; readerVersion: number };
  fleetPolicy: FleetMigrationPolicy;
  machinePool: WorkerPool | undefined;
  /** Embeds memories for `embed_backfill`; commits must carry its model and width. */
  embedder: Embedder;
  /** How long a job whose tenant write waits for the tenant's migration is put back. */
  tenantMigrationWaitMs: number;
  /** The notification relay, when push is configured: revoked devices' registrations go (M4b). */
  relay: NotificationRelay | undefined;
};
const tenantPoolLimits = {
  capacity: TENANT_POOL_CAPACITY,
  renewBeforeMs: TENANT_TOKEN_RENEW_BEFORE_MS,
  busyTimeoutMs: TENANT_DB_BUSY_TIMEOUT_MS,
  requestTimeoutMs: TENANT_DB_REQUEST_TIMEOUT_MS,
};

async function startApiJobs(
  db: ControlDb,
  clock: Clock,
  registry: ReturnType<typeof createRegistry>,
  options: r<ApiJobOptions>,
) {
  const { fleetPolicy } = options;
  const { canaryPercent } = fleetPolicy;
  const control = createControlRuntime(
    db,
    clock,
    options.startTicks,
    options.policy,
    options.logger,
    registry,
    fleetPolicy,
  );
  const pool = createTenantPool(
    options.provider,
    clock,
    tenantPoolLimits,
    options.range,
    options.migrations,
    options.logger,
  );
  let fleet: ReturnType<typeof startFleetMigrator> | undefined;
  let machines: ReturnType<typeof startMachineManager> | undefined;
  async function stop() {
    const stopped = await Promise.allSettled([fleet?.stop(), machines?.stop()]);
    try {
      await control.stop();
    } finally {
      await pool.close();
    }
    const failed = stopped.find(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    );
    if (failed !== undefined)
      throw new AppError("shutdown_failed", { cause: failed.reason });
  }
  try {
    const queries = createTenantFleetQueries(db, clock, canaryPercent);
    const running = control.start(
      controlHandlers(db, clock, pool, control.jobs, queries, options),
      options.relay,
    );
    fleet = startFleetMigrator(
      queries,
      control.jobs,
      options.range.readerVersion,
      fleetPolicy,
      running.ticks,
      running.signal,
      options.logger,
    );
    if (options.machinePool !== undefined)
      machines = startMachineManager({
        queries: createMachineQueries(
          db,
          assignmentOrder(
            options.machinePool.policy.maxRunningHistoryJobsPerTenant,
          ),
        ),
        pool: options.machinePool,
        clock,
        registry,
        ...running,
        logger: options.logger,
      });
    return { jobs: control.jobs, pool, stop };
  } catch (error) {
    try {
      await stop();
    } catch (closeError) {
      options.logger.error("api.shutdown_failed", errorFields(closeError));
    }
    throw error;
  }
}

export async function startApi(
  env: r<Env>,
  logger: r<ReturnType<typeof createLogger>>,
  sendMail: r<MailSender>,
  clock: Clock,
  startTicks: r<typeof startJobTicks>,
  listen: r<typeof startServers>,
  openControl: r<typeof openControlDb>,
  policy: r<ControlRuntimePolicy>,
  providerFactory: r<(control: ControlDb) => Promise<TenantDbProvider>>,
  provisioning: r<TenantProvisioning>,
  migrations: r<readonly TenantMigration[]>,
  range: r<{ oldestSchema: number; readerVersion: number }>,
  fleetPolicy: r<FleetMigrationPolicy>,
  embedder: r<Embedder>,
  uploadLockTtlMs: number = UPLOAD_LOCK_TTL_MS,
  sentry?: r<SentryReporter>,
  machinePool?: r<WorkerPool>,
  tenantMigrationWaitMs: number = TENANT_MIGRATION_WAIT_MS,
) {
  const db = await openControl({
    url: env.CONTROL_DB_URL,
    ...(env.CONTROL_DB_AUTH_TOKEN === undefined
      ? {}
      : { authToken: env.CONTROL_DB_AUTH_TOKEN }),
    logger,
  });
  let running: Awaited<ReturnType<typeof startApiJobs>> | undefined;
  try {
    const registry = createRegistry();
    running = await startApiJobs(db, clock, registry, {
      logger,
      sendMail,
      startTicks,
      policy,
      provider: await providerFactory(db),
      provisioning,
      migrations,
      range,
      fleetPolicy,
      machinePool,
      embedder,
      tenantMigrationWaitMs,
      relay: notificationRelay(env, fetch, clock, logger),
    });
    const app = createAuthenticatedApp(
      env,
      logger,
      registry,
      db,
      clock,
      running.jobs,
      {
        requiredSchemaVersion: range.readerVersion,
        capacityRetryAfterSeconds: Math.ceil(policy.sweepMs / 1000),
      },
      uploadLockTtlMs,
      running.pool,
      embedder,
      workerSide(machinePool, policy.workerLeaseMs, tenantMigrationWaitMs),
      sentry,
    );
    const servers = listen(app, env);
    return new ApiRuntime(db, running.stop, servers.shutdown);
  } catch (error) {
    try {
      await running?.stop();
    } catch (closeError) {
      logger.error("api.shutdown_failed", errorFields(closeError));
    }
    try {
      await db.close();
    } catch (closeError) {
      logger.error("api.shutdown_failed", errorFields(closeError));
    }
    throw error;
  }
}
