import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import type { FlyMachines } from "@server/api/adapters/fly-machines";
import {
  createFlyReplayRouter,
  type JobRouter,
  type StreamSocketEvents,
} from "@server/api/adapters/fly-replay";
import { createLocalMachines } from "@server/api/adapters/local-machines";
import {
  createLocalRouter,
  streamSockets,
} from "@server/api/adapters/local-router";
import { Env } from "@server/api/env";
import { startApi } from "@server/api/runtime";
import { startJobTicks } from "@server/api/schedulers/ticks";
import type { startServers } from "@server/api/server";
import {
  openControlDb,
  type ControlDb,
} from "@server/common/control-db/client";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { createJobLifecycle } from "@server/common/jobs/lifecycle";
import { createLogger } from "@server/common/platform/logger";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import {
  createFileTenantDbProvider,
  type TenantDbProvider,
} from "@server/common/tenant-db/provider";
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AUTH_TEST_ENV } from "./auth-harness-env";
import { createAuthRequest } from "./auth-harness-process";
import { createAuthHttpClient } from "./auth-http-client";
import { createManualClock } from "./clock";
import { makeControlDb } from "./control-db-fixture";
import { seedDevicesContext } from "./devices-fixture";
import { GROUP_PASSWORD } from "./groups-fixture";
import { createSeededJobRandom, makeJobRegistry } from "./job-fixture";
import {
  CAPABILITY_SECRET,
  createFakeMachines,
} from "./machine-manager-fixture";
import { migrateFileTenants } from "./tenant-db-fixture";
import { makeTempDir } from "./tmp";
import { seedStreamChat, streamAnswer } from "./window-streams";
import { SYNTHETIC_CHAT } from "./worker-device";
import { fakeEmbedder } from "./embedder-fake";
import { startFakeLlm } from "./llm-server";

type MachinesAndRouter = Readonly<{ machines: FlyMachines; router: JobRouter }>;
type WorkerApiOptions = {
  /** The machine pool's adapter and stream router; they receive a directory they may use. */
  machines: (root: string) => MachinesAndRouter;
  workerLeaseMs: number;
  deviceConnectTimeoutMs: number;
  /** Pool size; the queue position's Retry-After grows per full pool ahead. */
  maxMachines?: number;
  maxQueuedJobs?: number;
  /** Wraps the API's file tenant provider, for example to make some tenants slow to open. */
  tenantProvider?: (files: r<TenantDbProvider>) => r<TenantDbProvider>;
  /** The tenant schemas the API reads and writes; by default it reads and writes from version 1. */
  schemaRange?: { oldestSchema: number; readerVersion: number };
};
/** The Fly worker app the fake pool's router replays to. */
export const REPLAY_APP = "telephone-computer-workers";

/** Fake machines (they never run a worker) behind the real `fly-replay` router. */
export function fakeMachines(): MachinesAndRouter {
  return {
    machines: createFakeMachines().api,
    router: createFlyReplayRouter(REPLAY_APP),
  };
}

/** Local machines running `entrypoint`, reached through the local router. */
export function localMachines(
  entrypoint: string,
  env: Readonly<Record<string, string>> = {},
) {
  const logger = createLogger({ service: "api", strict: true, sink: () => {} });
  return (root: string): MachinesAndRouter => {
    const machines = createLocalMachines({ root, entrypoint, env }, logger);
    return {
      machines,
      router: createLocalRouter(
        (machineId) => machines.port(machineId),
        { connectTimeoutMs: 5000 },
        logger,
      ),
    };
  };
}

const START_MS = 1000;
const tls = (name: string) =>
  Bun.file(fileURLToPath(new URL(`./auth-tls/${name}`, import.meta.url)));

/** An API on loopback whose application and private origin are known only after start. */
function listeners(
  logger: r<ReturnType<typeof createLogger>>,
  privateOrigin: (origin: string) => void,
) {
  let application: Parameters<typeof startServers>[0] | undefined;
  const publicServer = Bun.serve<StreamSocketEvents>({
    port: 0,
    hostname: "127.0.0.1",
    tls: { cert: tls("localhost-cert.pem"), key: tls("localhost-key.pem") },
    fetch: (request, server) =>
      application === undefined
        ? new Response(null, { status: 503 })
        : application.public.fetch(request, {
            upgrade: (upgraded, events) =>
              server.upgrade(upgraded, { data: events }),
          }),
    websocket: streamSockets,
  });
  const listen: typeof startServers = (app, settings) => {
    application = app;
    const privateServer = Bun.serve({
      port: settings.PRIVATE_PORT,
      hostname: "127.0.0.1",
      fetch: (request) => app.private.fetch(request),
    });
    privateOrigin(`http://127.0.0.1:${privateServer.port}`);
    logger.info("api.listening", { kind: "private", port: privateServer.port });
    return {
      public: publicServer,
      private: privateServer,
      shutdown: async () => {
        await Promise.all([publicServer.stop(true), privateServer.stop(true)]);
      },
    };
  };
  return { publicServer, listen };
}

function machinePool(
  pool: MachinesAndRouter,
  options: r<WorkerApiOptions>,
  privateOrigin: () => string,
  llm: r<{ baseUrl: string; apiKey: string }>,
) {
  return {
    ...pool,
    // The production values, so tests can state the Retry-After answers.
    streamRetry: { startingSeconds: 1, perPoolSeconds: 5, maxSeconds: 60 },
    image: "local",
    get apiPrivateUrl() {
      return privateOrigin();
    },
    capabilitySecret: CAPABILITY_SECRET,
    llm: { baseUrl: llm.baseUrl, apiKey: llm.apiKey },
    policy: {
      maxMachines: options.maxMachines ?? 4,
      startTimeoutMs: 3_600_000,
      idleTtlMs: 3_600_000,
      reconcileMs: 3_600_000,
      assignBatchSize: 16,
      capabilityTtlMs: 3_600_000,
      jobPort: 8080,
      guest: { cpu_kind: "shared" as const, cpus: 1, memory_mb: 1024 },
      deviceConnectTimeoutMs: options.deviceConnectTimeoutMs,
      streamTicketTtlMs: 30_000,
      streamTicketPurgeBatch: 100,
      maxRunningHistoryJobsPerTenant: 2,
    },
  };
}

/** Kills every worker process a local machine booted, so none outlives its test. */
function killWorkers(machinesRoot: string): void {
  const path = join(machinesRoot, "registry", "registry.sqlite");
  if (!existsSync(path)) return;
  const registry = new Database(path, { readonly: true });
  try {
    const rows = registry
      .query(
        "SELECT pid FROM machine_events WHERE kind = 'booted' AND pid IS NOT NULL",
      )
      .all() as { pid: number }[];
    for (const { pid } of rows) {
      try {
        process.kill(pid, "SIGKILL");
      } catch (error) {
        if (!(
          error instanceof Error &&
          "code" in error &&
          error.code === "ESRCH"
        ))
          throw error;
      }
    }
  } finally {
    registry.close();
  }
}

/** Re-checks a condition on every API log line (each tick logs), never on a timer. */
function waiter(changed: EventTarget) {
  return async (check: () => Promise<boolean>, timeoutMs = 20_000) => {
    const signal = AbortSignal.timeout(timeoutMs);
    for (;;) {
      signal.throwIfAborted();
      const next = Promise.withResolvers<void>();
      const wake = () => next.resolve();
      const abort = () => next.reject(signal.reason);
      changed.addEventListener("changed", wake);
      signal.addEventListener("abort", abort, { once: true });
      try {
        if (await check()) return;
        await next.promise;
      } finally {
        changed.removeEventListener("changed", wake);
        signal.removeEventListener("abort", abort);
      }
    }
  };
}

/** One attempt per job and a fast sweep, so tests see failures and queue changes at once. */
function runtimePolicy(options: r<WorkerApiOptions>) {
  return {
    maxAttempts: 1,
    concurrency: 1,
    controlLeaseMs: 60_000,
    workerLeaseMs: options.workerLeaseMs,
    sweepMs: 20,
    retryBaseMs: 1,
    retryMaxMs: 1,
    reapBatchSize: 100,
    maxQueuedJobs: options.maxQueuedJobs ?? 1000,
    claimOffsetMax: 0,
    random: createSeededJobRandom(7),
  };
}

async function launch(
  fixture: r<Awaited<ReturnType<typeof makeControlDb>>>,
  root: string,
  options: r<WorkerApiOptions>,
  llm: r<{ baseUrl: string; apiKey: string }>,
) {
  const clock = createManualClock(START_MS);
  const lines: string[] = [];
  const changed = new EventTarget();
  const logger = createLogger({
    service: "api",
    strict: true,
    sink: (line: string) => {
      lines.push(line);
      changed.dispatchEvent(new Event("changed"));
    },
  });
  let privateUrl = "";
  const { publicServer, listen } = listeners(logger, (origin) => {
    privateUrl = origin;
  });
  const env = Env.assert({
    ...AUTH_TEST_ENV,
    PORT: "0",
    PRIVATE_PORT: "0",
    MIN_APP_VERSION: "1.2.3",
    SHUTDOWN_GRACE_MS: "1000",
    CONTROL_DB_URL: fixture.url,
    TENANT_DB_FILE_ROOT: join(root, "tenants"),
    AUTH_BASE_URL: `https://127.0.0.1:${publicServer.port}`,
  });
  mkdirSync(join(root, "tenants"), { recursive: true });
  const files = await createFileTenantDbProvider(join(root, "tenants"));
  const provider = options.tenantProvider?.(files) ?? files;
  const runtime = await startApi(
    env,
    logger,
    async (_payload, signal) => {
      signal.throwIfAborted();
    },
    clock,
    startJobTicks,
    listen,
    openControlDb,
    runtimePolicy(options),
    async () => provider,
    { kind: "file" },
    tenantMigrations(EMBEDDING_DIMS),
    options.schemaRange ?? { oldestSchema: 1, readerVersion: 1 },
    { concurrency: 2, enqueueBatchSize: 100, canaryPercent: 1 },
    fakeEmbedder(),
    30_000,
    undefined,
    machinePool(
      options.machines(join(root, "machines")),
      options,
      () => privateUrl,
      llm,
    ),
  );
  return {
    clock,
    lines,
    changed,
    runtime,
    origin: `https://127.0.0.1:${publicServer.port}`,
    privateUrl: () => privateUrl,
  };
}

/** Users, devices' groups, and the synthetic chat the scripted device streams, in the owner's paid group. */
async function seed(control: ControlDb) {
  const context = await seedDevicesContext(control, START_MS, {
    chatCount: 1,
    sessionCount: 0,
  });
  await seedStreamChat(control, context.users[0]!.userId, SYNTHETIC_CHAT, {
    groupId: context.groupId,
    assignedAt: START_MS,
  });
  return context;
}

/**
 * One in-process API with a machine pool, a manual clock (leases expire only
 * when a test advances it), seeded users, and HTTPS sessions for devices.
 */
export async function startWorkerApi(options: r<WorkerApiOptions>) {
  const fixture = await makeControlDb();
  const root = await makeTempDir("telephone-computer-worker-api-");
  // Workers call this fake model endpoint, as the machine manager tells them to.
  const llm = startFakeLlm();
  try {
    await migrateControlDb(fixture.control.db);
    const context = await seed(fixture.control);
    // Fencing claims bump the chat's fence in the owner's tenant DB.
    await migrateFileTenants(
      join(root, "tenants"),
      context.users.map((user) => user.userId),
    );
    const api = await launch(fixture, root, options, llm);
    const ca = await tls("ca-cert.pem").text();
    const http = createAuthHttpClient(ca);
    const jobs = createJobLifecycle(
      fixture.control,
      makeJobRegistry(1, options.workerLeaseMs),
      {
        limits: {
          maxQueuedJobs: 1000,
          reapBatchSize: 100,
          retryBaseMs: 1,
          retryMaxMs: 1,
          claimOffsetMax: 0,
          enqueueBatchSize: 100,
          migrationConcurrency: 2,
        },
        random: createSeededJobRandom(3),
      },
      api.clock,
      createLogger({ service: "test", strict: true, sink: () => undefined }),
    );
    return {
      ...api,
      ...context,
      control: fixture.control,
      tenantId: context.users[0]!.userId,
      llm,
      machinesRoot: join(root, "machines"),
      /** The owners' file tenant DBs, which the API's tenant pool opens. */
      tenantsRoot: join(root, "tenants"),
      jobs,
      ca,
      until: waiter(api.changed),
      /** A stream request with only these headers: no session cookie. */
      stream: (
        jobId: string,
        headers: Readonly<Record<string, string>>,
        search?: string,
      ) => streamAnswer(http.request, api.origin, jobId, headers, search),
      session: async (userIndex = 0) => {
        const request = createAuthRequest(api.origin, http.request);
        const response = await request("/api/auth/sign-in/email", {
          email: context.users[userIndex]!.email,
          password: GROUP_PASSWORD,
        });
        if (response.status !== 200)
          throw new Error("Worker API sign-in failed");
        await response.arrayBuffer();
        return request;
      },
      cleanup: async () => {
        try {
          killWorkers(join(root, "machines"));
          http.close();
          await api.runtime.shutdown();
        } finally {
          await llm.stop();
          rmSync(root, { recursive: true, force: true });
          await fixture.cleanup();
        }
      },
    };
  } catch (error) {
    await llm.stop();
    rmSync(root, { recursive: true, force: true });
    await fixture.cleanup();
    throw error;
  }
}
export type WorkerApi = Awaited<ReturnType<typeof startWorkerApi>>;
