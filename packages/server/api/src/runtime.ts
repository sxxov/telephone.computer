import { SPACE_READY_WAIT_MS } from "@common/contracts/limits";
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
import type { NotificationRelay } from "./adapters/notification-relay";
import type { EmailSender } from "./adapters/email";
import { inviteEmailsOn, outboundServices } from "./adapters/outbound";
import { createTenantEraser } from "./adapters/tenant-eraser";
import { ApiRuntime } from "./api-runtime";
import { createApp } from "./app";
import { actorContext } from "./auth/actor";
import type { ControlAuth } from "./auth/auth";
import { createApiAuth } from "./auth/api-auth";
import { createBilling, NO_STORES } from "./billing/wiring";
import type { StoreVerifiers } from "./billing";
import type { BillingService } from "./billing/service";
import type { IdTokenSource } from "./auth/id-token";
import type { Env } from "./env";
import type { TenantProvisioning } from "./jobs/provision-tenant";
import { controlHandlers } from "./jobs/control-handlers";
import type { SentryReporter } from "./sentry";
import { budgetedLlm, type LlmBudget } from "./llm-budget";
import {
  GROUP_INVITE_POLICY,
  TENANT_MIGRATION_WAIT_MS,
  UPLOAD_LOCK_TTL_MS,
} from "./limits";
import { createAccountDeletionRoutes } from "./routes/account-deletion";
import { createChangesRoutes } from "./routes/changes";
import {
  createBillingRoutes,
  createBillingWebhookRoutes,
} from "./routes/billing";
import { createChatsRoutes } from "./routes/chats";
import { createDevicesRoutes } from "./routes/devices";
import { createPushRoutes } from "./routes/push-capability";
import { createGroupsRoutes } from "./routes/groups";
import { createMeRoutes } from "./routes/me";
import { createMemoryRoutes } from "./routes/memory-routes";
import { createUploadLocksRoutes } from "./routes/upload-locks";
import type { SpaceReadyWait } from "./routes/groups-create";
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
  | "defer"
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
  budget: LlmBudget;
};

/** The worker side of the app, when the API runs a machine pool. */
function workerSide(
  pool: r<WorkerPool> | undefined,
  policy: r<ControlRuntimePolicy>,
  tenantMigrationWaitMs: number,
  budget: LlmBudget,
): r<WorkerSide> | undefined {
  return pool === undefined
    ? undefined
    : { pool, leaseMs: policy.workerLeaseMs, tenantMigrationWaitMs, budget };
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
  /** How long a job whose tenant write waits for the tenant's migration is put back. */
  tenantMigrationWaitMs: number;
};

function createAuthenticatedApp(
  env: r<Env>,
  logger: r<ReturnType<typeof createLogger>>,
  registry: ReturnType<typeof createRegistry>,
  db: ControlDb,
  clock: Clock,
  auth: r<ControlAuth>,
  jobs: r<AppJobs>,
  ready: r<SpaceReadyWait>,
  groupPolicy: r<GroupPolicy>,
  uploadLockTtlMs: number,
  tenants: TenantPool,
  embedder: Embedder,
  worker: r<WorkerSide> | undefined,
  sentry: r<SentryReporter> | undefined,
) {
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
  app.public.route("/v2", createMeRoutes(db, clock, logger));
  app.public.route(
    "/v2",
    createAccountDeletionRoutes(db, clock, logger, auth.confirm),
  );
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
      { ...GROUP_INVITE_POLICY, ...groupPolicy },
      jobs,
      ready,
      inviteEmailsOn(env),
    ),
  );
  app.public.route(
    "/v2",
    createMemoryRoutes(db, tenants, jobs, embedder, clock, logger, groupPolicy),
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
  /** OpenAI's spend limit as the API knows it (C141): a held `embed_backfill` job waits for the hold to end, and the machine manager gives out no machines while it holds. */
  budget: LlmBudget;
  /** How long a job whose tenant write waits for the tenant's migration is put back. */
  tenantMigrationWaitMs: number;
  /** The notification relay, when push is configured: revoked devices' registrations go (M4b). */
  relay: NotificationRelay | undefined;
  /** Erases a deleted account's tenant database (P3-15). */
  eraser: ReturnType<typeof createTenantEraser>;
  /** Store billing: its sweep lapses and expires store-funded Spaces (P3-19). */
  billing: BillingService;
  /** The email provider for invite emails (C137); undefined keeps email off. */
  email: EmailSender | undefined;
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
      options,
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
        budget: options.budget,
        clock,
        registry,
        ...running,
        logger: options.logger,
      });
    return { jobs: control.jobs, settlements: control.settlements, pool, stop };
  } catch (error) {
    try {
      await stop();
    } catch (closeError) {
      options.logger.error("api.shutdown_failed", errorFields(closeError));
    }
    throw error;
  }
}

/** Stops what a failed start began and closes the control DB; a failure here is logged, the start's error is thrown. */
async function releaseAfterFailure(
  running: r<{ stop: () => Promise<void> }> | undefined,
  db: ControlDb,
  logger: r<ReturnType<typeof createLogger>>,
) {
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
}

export async function startApi(
  env: r<Env>,
  logger: r<ReturnType<typeof createLogger>>,
  idTokens: r<IdTokenSource>,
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
  stores: r<StoreVerifiers> = NO_STORES,
  spaceReadyWaitMs: number = SPACE_READY_WAIT_MS,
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
    // OpenAI's spend limit (C141): the routes that start paid jobs, the machine manager and the API's embeddings obey it.
    const llm = budgetedLlm(db, clock, logger, registry, embedder);
    const billing = createBilling(db, clock, registry, stores, logger, range);
    running = await startApiJobs(db, clock, registry, {
      logger,
      startTicks,
      policy,
      provider: await providerFactory(db),
      provisioning,
      migrations,
      range,
      fleetPolicy,
      machinePool,
      embedder: llm.embedder,
      budget: llm.budget,
      tenantMigrationWaitMs,
      ...outboundServices(env, fetch, clock, logger),
      eraser: createTenantEraser(env, provisioning, db),
      billing,
    });
    const app = createAuthenticatedApp(
      env,
      logger,
      registry,
      db,
      clock,
      createApiAuth(env, db, clock, idTokens, logger),
      running.jobs,
      { settlements: running.settlements, waitMs: spaceReadyWaitMs },
      {
        requiredSchemaVersion: range.readerVersion,
        capacityRetryAfterSeconds: Math.ceil(policy.sweepMs / 1000),
        tenantMigrationWaitMs,
      },
      uploadLockTtlMs,
      running.pool,
      llm.embedder,
      workerSide(machinePool, policy, tenantMigrationWaitMs, llm.budget),
      sentry,
    );
    // The signed-in billing routes sit behind the session middleware; the stores' webhooks carry no session
    // and each message is checked against the store's own signature (C129).
    app.public.route("/v2/billing", createBillingRoutes(billing));
    app.public.route("/webhooks", createBillingWebhookRoutes(billing, logger));
    const servers = listen(app, env);
    return new ApiRuntime(db, running.stop, servers.shutdown);
  } catch (error) {
    await releaseAfterFailure(running, db, logger);
    throw error;
  }
}
