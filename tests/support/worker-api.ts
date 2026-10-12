import type { FlyMachines } from "@server/api/adapters/fly-machines";
import { Env } from "@server/api/env";
import { startApi } from "@server/api/runtime";
import type { MachinePool } from "@server/api/schedulers/machine-manager";
import { startJobTicks } from "@server/api/schedulers/ticks";
import type { startServers } from "@server/api/server";
import { openControlDb } from "@server/common/control-db/client";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { createJobLifecycle } from "@server/common/jobs/lifecycle";
import { createLogger } from "@server/common/platform/logger";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { createFileTenantDbProvider } from "@server/common/tenant-db/provider";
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
import { CAPABILITY_SECRET } from "./machine-manager-fixture";
import { makeTempDir } from "./tmp";

type WorkerApiOptions = {
  /** The machine pool's adapter; it receives a directory it may use. */
  machines: (root: string) => FlyMachines;
  workerLeaseMs: number;
  deviceConnectTimeoutMs: number;
};

const START_MS = 1000;
const tls = (name: string) =>
  Bun.file(fileURLToPath(new URL(`./auth-tls/${name}`, import.meta.url)));

/** An API on loopback whose application and private origin are known only after start. */
function listeners(
  logger: r<ReturnType<typeof createLogger>>,
  privateOrigin: (origin: string) => void,
) {
  let application: Parameters<typeof startServers>[0] | undefined;
  const publicServer = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    tls: { cert: tls("localhost-cert.pem"), key: tls("localhost-key.pem") },
    fetch: (request) =>
      application === undefined
        ? new Response(null, { status: 503 })
        : application.public.fetch(request),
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
  machines: FlyMachines,
  options: r<WorkerApiOptions>,
  privateOrigin: () => string,
): MachinePool {
  return {
    machines,
    image: "local",
    get apiPrivateUrl() {
      return privateOrigin();
    },
    capabilitySecret: CAPABILITY_SECRET,
    policy: {
      maxMachines: 4,
      startTimeoutMs: 3_600_000,
      idleTtlMs: 3_600_000,
      reconcileMs: 3_600_000,
      assignBatchSize: 16,
      capabilityTtlMs: 3_600_000,
      jobPort: 8080,
      guest: { cpu_kind: "shared", cpus: 1, memory_mb: 1024 },
      deviceConnectTimeoutMs: options.deviceConnectTimeoutMs,
      streamTicketTtlMs: 30_000,
      streamTicketPurgeBatch: 100,
    },
  };
}

/** Kills every worker process a local machine booted, so none outlives its test. */
function killWorkers(machinesRoot: string): void {
  const path = join(machinesRoot, "registry.sqlite");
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

async function launch(
  fixture: r<Awaited<ReturnType<typeof makeControlDb>>>,
  root: string,
  options: r<WorkerApiOptions>,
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
  mkdirSync(join(root, "tenants"));
  const provider = await createFileTenantDbProvider(join(root, "tenants"));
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
    {
      maxAttempts: 1,
      concurrency: 1,
      controlLeaseMs: 60_000,
      workerLeaseMs: options.workerLeaseMs,
      sweepMs: 20,
      retryBaseMs: 1,
      retryMaxMs: 1,
      reapBatchSize: 100,
      maxQueuedJobs: 1000,
      claimOffsetMax: 0,
      random: createSeededJobRandom(7),
    },
    async () => provider,
    { kind: "file" },
    tenantMigrations,
    { oldestSchema: 1, readerVersion: 1 },
    { concurrency: 2, enqueueBatchSize: 100, canaryPercent: 1 },
    30_000,
    undefined,
    machinePool(
      options.machines(join(root, "machines")),
      options,
      () => privateUrl,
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

/**
 * One in-process API with a machine pool, a manual clock (leases expire only
 * when a test advances it), seeded users, and HTTPS sessions for devices.
 */
export async function startWorkerApi(options: r<WorkerApiOptions>) {
  const fixture = await makeControlDb();
  const root = await makeTempDir("telephone-computer-worker-api-");
  try {
    await migrateControlDb(fixture.control.db);
    const context = await seedDevicesContext(fixture.control, START_MS, {
      chatCount: 1,
      sessionCount: 0,
    });
    const api = await launch(fixture, root, options);
    const http = createAuthHttpClient(await tls("ca-cert.pem").text());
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
      machinesRoot: join(root, "machines"),
      jobs,
      until: waiter(api.changed),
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
          rmSync(root, { recursive: true, force: true });
          await fixture.cleanup();
        }
      },
    };
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    await fixture.cleanup();
    throw error;
  }
}
export type WorkerApi = Awaited<ReturnType<typeof startWorkerApi>>;
