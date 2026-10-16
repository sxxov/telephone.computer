import { openControlDb } from "@server/common/control-db/client";
import type { ControlDb } from "@server/common/control-db/client";
import { createTenantQueries } from "@server/common/control-db/queries/tenants";
import { createLlmGateway } from "@server/common/llm/gateway";
import { openAiTransport } from "@server/common/llm/openai";
import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { systemClock } from "@server/common/platform/clock";
import { loadEnv } from "@server/common/platform/env";
import { errorFields } from "@server/common/platform/errors";
import { createLogger } from "@server/common/platform/logger";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import {
  createFileTenantDbProvider,
  type TenantDbProvider,
} from "@server/common/tenant-db/provider";
import { createTursoTenantDbProvider } from "@server/common/tenant-db/turso-provider";
import {
  createFlyMachines,
  FLY_MACHINES_API_URL,
} from "./adapters/fly-machines";
import { createFlyReplayRouter } from "./adapters/fly-replay";
import { createLocalMachines } from "./adapters/local-machines";
import { createLocalRouter } from "./adapters/local-router";
import {
  createTursoPlatform,
  TURSO_PLATFORM_API_URL,
} from "./adapters/turso-platform";
import { createRemoteKeys } from "./auth/id-token";
import { createStoreVerifiers } from "./billing";
import { APPLE_ROOT_CERTIFICATES } from "./billing/apple-roots";
import type { TenantProvisioning } from "./jobs/provision-tenant";
import { Env } from "./env";
import {
  CONTROL_RUNTIME_POLICY,
  FLEET_MIGRATION_POLICY,
  SENTRY_FLUSH_TIMEOUT_MS,
  FLY_MACHINES_POLICY,
  LOCAL_ROUTER_CONNECT_TIMEOUT_MS,
  MACHINE_POOL_POLICY,
  STREAM_RETRY_POLICY,
  TENANT_MIGRATION_WAIT_MS,
  TURSO_PLATFORM_POLICY,
  UPLOAD_LOCK_TTL_MS,
} from "./limits";
import { startApi } from "./runtime";
import type { WorkerPool } from "./routes/worker-routes";
import { startJobTicks } from "./schedulers/ticks";
import { loadSentry, type SentryReporter } from "./sentry";
import { startServers } from "./server";

const logger = createLogger({ service: "api" });
let sentry: SentryReporter | undefined;

function machinePool(env: r<Env>): WorkerPool | undefined {
  if (env.WORKER_MACHINES === undefined) return undefined;
  const common = {
    apiPrivateUrl: env.API_PRIVATE_URL,
    capabilitySecret: env.JOB_CAPABILITY_SECRET,
    llm: {
      baseUrl: env.WORKER_LLM_BASE_URL,
      apiKey: env.WORKER_LLM_API_KEY ?? env.OPENAI_API_KEY,
    },
    policy: MACHINE_POOL_POLICY,
    streamRetry: STREAM_RETRY_POLICY,
  };
  if (env.WORKER_MACHINES === "local") {
    const machines = createLocalMachines(
      {
        root: env.LOCAL_MACHINES_ROOT,
        entrypoint: env.LOCAL_WORKER_ENTRYPOINT,
        env: {},
      },
      logger,
    );
    return {
      ...common,
      // Local machines run the worker entrypoint directly; there is no image.
      image: "local",
      machines,
      router: createLocalRouter(
        (machineId) => machines.port(machineId),
        { connectTimeoutMs: LOCAL_ROUTER_CONNECT_TIMEOUT_MS },
        logger,
      ),
    };
  }
  return {
    ...common,
    image: env.WORKER_IMAGE,
    machines: createFlyMachines(
      new URL(FLY_MACHINES_API_URL),
      { app: env.FLY_WORKER_APP, token: env.FLY_API_TOKEN },
      fetch,
      systemClock,
      FLY_MACHINES_POLICY,
      logger,
    ),
    router: createFlyReplayRouter(env.FLY_WORKER_APP),
  };
}

try {
  const env = loadEnv(Env);
  sentry = await loadSentry(env, undefined);
  let providerFactory: (control: ControlDb) => Promise<TenantDbProvider>;
  let provisioning: TenantProvisioning;
  if (env.TENANT_DB_PROVIDER === "file") {
    providerFactory = async () =>
      createFileTenantDbProvider(env.TENANT_DB_FILE_ROOT);
    provisioning = { kind: "file" };
  } else {
    const platform = createTursoPlatform(
      new URL(TURSO_PLATFORM_API_URL),
      {
        organization: env.TURSO_ORGANIZATION,
        group: env.TURSO_GROUP,
        managementToken: env.TURSO_GROUP_API_TOKEN,
      },
      fetch,
      systemClock,
      TURSO_PLATFORM_POLICY,
      logger,
    );
    providerFactory = async (control) =>
      createTursoTenantDbProvider(
        platform,
        createTenantQueries(control).routing,
        TURSO_PLATFORM_POLICY.requestTimeoutMs,
      );
    provisioning = { kind: "turso", platform, group: env.TURSO_GROUP };
  }
  const keys = createRemoteKeys({
    apple: env.APPLE_JWKS_URL,
    google: env.GOOGLE_JWKS_URL,
  });
  const runtime = await startApi(
    env,
    logger,
    { keys, clock: systemClock },
    systemClock,
    startJobTicks,
    startServers,
    openControlDb,
    {
      ...CONTROL_RUNTIME_POLICY,
      random: Math.random,
    },
    providerFactory,
    provisioning,
    tenantMigrations(EMBEDDING_DIMS),
    // Versions 2 to 5 (source changes, revision order, memory text search, user-deleted memories) are expand-only,
    // so this code still reads version 1 tenants. It writes only tenants at version 5, whose text index its commits
    // write and whose invalidations take the reason `user_deleted`; a write to an older tenant queues that
    // tenant's migration and waits (P3-09).
    {
      oldestSchema: 1,
      readerVersion: 5,
    },
    FLEET_MIGRATION_POLICY,
    createLlmGateway(env.OPENAI_API_KEY, openAiTransport, systemClock, logger),
    UPLOAD_LOCK_TTL_MS,
    sentry,
    machinePool(env),
    TENANT_MIGRATION_WAIT_MS,
    // Native store billing (C129): off for a store whose product ids the owner has not set.
    createStoreVerifiers({
      env,
      appleRoots: APPLE_ROOT_CERTIFICATES,
      googleKeys: keys.google,
      clock: systemClock,
      logger,
      request: fetch,
    }),
  );
  process.once("SIGTERM", () => {
    void runtime
      .shutdown()
      .finally(() => sentry?.close(SENTRY_FLUSH_TIMEOUT_MS))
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
  await sentry?.close(SENTRY_FLUSH_TIMEOUT_MS);
}
