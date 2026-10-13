import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { createClient } from "@libsql/client";
import { Env } from "@server/api/env";
import { startApi } from "@server/api/runtime";
import type { startServers } from "@server/api/server";
import {
  openControlDb,
  type ControlDb,
} from "@server/common/control-db/client";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { createLogger } from "@server/common/platform/logger";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { createFileTenantDbProvider } from "@server/common/tenant-db/provider";
import { type } from "arktype";
import { sql } from "kysely";
import { fileURLToPath } from "node:url";
import { AUTH_TEST_ENV } from "./auth-harness-env";
import { createAuthRequest } from "./auth-harness-process";
import { createAuthHttpClient } from "./auth-http-client";
import { createManualClock } from "./clock";
import { makeControlDbFile } from "./control-db-file";
import { seedControlDb } from "./control-db-fixture";
import { seedGroupUsers } from "./groups-fixture";
import { fakeEmbedder } from "./embedder-fake";

function createTlsListener() {
  let application: Parameters<typeof startServers>[0] | undefined;
  const publicServer = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    tls: {
      cert: Bun.file(
        fileURLToPath(
          new URL("./auth-tls/localhost-cert.pem", import.meta.url),
        ),
      ),
      key: Bun.file(
        fileURLToPath(new URL("./auth-tls/localhost-key.pem", import.meta.url)),
      ),
    },
    fetch: (request) =>
      application === undefined
        ? new Response(null, { status: 503 })
        : application.public.fetch(request),
  });
  const listen: typeof startServers = (app, settings) => {
    application = app;
    const privateServer = Bun.serve({
      port: settings.PRIVATE_PORT,
      hostname: settings.PRIVATE_HOST,
      fetch: (request) => app.private.fetch(request),
    });
    return {
      public: publicServer,
      private: privateServer,
      shutdown: async () => {
        await Promise.all([
          publicServer.stop(false),
          privateServer.stop(false),
        ]);
      },
    };
  };
  return {
    listen,
    origin: `https://127.0.0.1:${publicServer.port}`,
    stop: () => publicServer.stop(true),
  };
}

async function startRecoveryRuntime(
  url: string,
  logger: r<ReturnType<typeof createLogger>>,
  origin: string,
  listen: r<typeof startServers>,
  openControl: r<typeof openControlDb>,
) {
  const env = Env.assert({
    ...AUTH_TEST_ENV,
    AUTH_BASE_URL: origin,
    PORT: "0",
    PRIVATE_PORT: "0",
    MIN_APP_VERSION: "1.2.3",
    SHUTDOWN_GRACE_MS: "1000",
    CONTROL_DB_URL: url,
    TENANT_DB_FILE_ROOT: fileURLToPath(new URL("./tenants/", url)),
  });
  const ticks = new EventTarget();
  return startApi(
    env,
    logger,
    async (_payload, signal) => {
      signal.throwIfAborted();
    },
    createManualClock(1000),
    () => ({ events: ticks, stop: () => {} }),
    listen,
    openControl,
    {
      maxAttempts: 3,
      controlLeaseMs: 1000,
      workerLeaseMs: 1000,
      concurrency: 1,
      sweepMs: 1,
      maxQueuedJobs: 100,
      reapBatchSize: 10,
      retryBaseMs: 10,
      retryMaxMs: 100,
      claimOffsetMax: 0,
      random: () => 0.5,
    },
    async () => {
      if (env.TENANT_DB_PROVIDER !== "file")
        throw new Error("Auth recovery requires file tenants");
      return createFileTenantDbProvider(env.TENANT_DB_FILE_ROOT);
    },
    { kind: "file" },
    tenantMigrations(EMBEDDING_DIMS),
    { oldestSchema: 1, readerVersion: 1 },
    { concurrency: 8, enqueueBatchSize: 100, canaryPercent: 1 },
    fakeEmbedder(),
  );
}

async function forceNativeRecovery(control: ControlDb, url: string) {
  const locker = createClient({ url });
  const retryWaiting = Promise.withResolvers<void>();
  const releaseRetry = Promise.withResolvers<void>();
  let attempts = 0;
  let write: Promise<unknown> | undefined;
  try {
    // A temporary table lives only on the native connection that created it.
    await control.run(sql`CREATE TEMP TABLE connection_marker (id INTEGER)`);
    await locker.execute("BEGIN IMMEDIATE");
    write = control.withWriteRetry(
      () => {
        attempts++;
        return control.batch([
          control.db
            .updateTable("groups")
            .set({ access_epoch: sql`access_epoch + 1` })
            .where("id", "=", "group-1"),
        ]);
      },
      AbortSignal.timeout(5000),
      {
        attempts: 2,
        random: () => 0.5,
        sleep: async (_ms: number, signal: r<AbortSignal>) => {
          signal.throwIfAborted();
          retryWaiting.resolve();
          await releaseRetry.promise;
        },
      },
    );
    void write.catch((error: unknown) => retryWaiting.reject(error));
    await retryWaiting.promise;
    await locker.execute("COMMIT");
    releaseRetry.resolve();
    await write;
    const row = await control.db
      .selectFrom("groups")
      .select("access_epoch")
      .where("id", "=", "group-1")
      .executeTakeFirstOrThrow();
    const marker = await control.run(
      sql`SELECT count(*) AS count FROM temp.sqlite_master WHERE name = 'connection_marker'`,
    );
    return {
      attempts,
      replaced: marker.rows[0]?.["count"] === 0,
      epoch: row.access_epoch,
    };
  } finally {
    locker.close();
    releaseRetry.resolve();
    if (write !== undefined) await Promise.allSettled([write]);
  }
}

async function seedRecoveryControl(control: ControlDb) {
  await migrateControlDb(control.db);
  await seedControlDb(control);
  await seedGroupUsers(control, 1);
  // A retained completed baseline rollout supplies the existing startup barrier.
  await control.batch([
    control.db.insertInto("tenant_fleet_rollouts").values({
      target_version: 1,
      phase: "complete",
      created_at: 1000,
      updated_at: 1000,
    }),
    control.db.insertInto("tenant_fleet_canaries").values({
      target_version: 1,
      tenant_id: "group-user-0",
    }),
  ]);
}

export async function makeAuthRecoveryApi() {
  const file = await makeControlDbFile();
  const lines: string[] = [];
  const startup = Promise.withResolvers<void>();
  const pending = new Set(["fleet.migration", "job.claim", "job.reap"]);
  const budget = AbortSignal.timeout(5000);
  const abort = () =>
    startup.reject(new Error("Auth recovery API startup timed out"));
  budget.addEventListener("abort", abort, { once: true });
  const logger = createLogger({
    service: "api",
    strict: true,
    sink: (line: string) => {
      lines.push(line);
      pending.delete(type({ event: "string" }).assert(JSON.parse(line)).event);
      if (pending.size === 0) startup.resolve();
    },
  });
  let listener: ReturnType<typeof createTlsListener> | undefined;
  let runtime: Awaited<ReturnType<typeof startApi>> | undefined;
  let client: ReturnType<typeof createAuthHttpClient> | undefined;
  const opened = Promise.withResolvers<ControlDb>();
  try {
    listener = createTlsListener();
    runtime = await startRecoveryRuntime(
      file.url,
      logger,
      listener.origin,
      listener.listen,
      async (options) => {
        const control = await openControlDb({ ...options, busyTimeoutMs: 0 });
        try {
          await seedRecoveryControl(control);
          opened.resolve(control);
          return control;
        } catch (error) {
          await control.close();
          throw error;
        }
      },
    );
    const control = await opened.promise;
    await startup.promise;
    budget.removeEventListener("abort", abort);
    const ca = await Bun.file(
      fileURLToPath(new URL("./auth-tls/ca-cert.pem", import.meta.url)),
    ).text();
    const running = runtime;
    const http = createAuthHttpClient(ca);
    client = http;
    return {
      lines,
      request: createAuthRequest(listener.origin, http.request),
      recover: () => forceNativeRecovery(control, file.url),
      cleanup: async () => {
        http.close();
        try {
          await running.shutdown();
        } finally {
          await file.cleanup();
        }
      },
    };
  } catch (error) {
    client?.close();
    budget.removeEventListener("abort", abort);
    try {
      if (runtime !== undefined) await runtime.shutdown();
      else await listener?.stop();
    } finally {
      await file.cleanup();
    }
    throw error;
  }
}
