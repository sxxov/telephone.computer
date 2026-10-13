import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { Env } from "@server/api/env";
import { startApi } from "@server/api/runtime";
import { startServers } from "@server/api/server";
import { openControlDb } from "@server/common/control-db/client";
import { createLogger } from "@server/common/platform/logger";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { createFileTenantDbProvider } from "@server/common/tenant-db/provider";
import { expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { AUTH_TEST_ENV } from "../../../support/auth-harness-env";
import { createManualClock } from "../../../support/clock";
import { makeTempDir } from "../../../support/tmp";
import { fakeEmbedder } from "../../../support/embedder-fake";

const DEADLINE_MS = 300;
// Scheduler slack on a loaded CI host. The sum stays under the API's 1 s readiness deadline,
// and the logged code below shows the control DB deadline, not the readiness one, answered.
const MARGIN_MS = 500;

// A control DB endpoint that accepts every request and never answers it.
function startStalledControlDb() {
  let open = 0;
  let idle = Promise.withResolvers<void>();
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request) => {
      open++;
      const closed = Promise.withResolvers<Response>();
      request.signal.addEventListener(
        "abort",
        () => {
          open--;
          if (open === 0) idle.resolve();
          closed.resolve(new Response(null, { status: 499 }));
        },
        { once: true },
      );
      return closed.promise;
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    // Resolves once the client has closed every request it sent.
    idle: () => {
      if (open === 0) return Promise.resolve();
      idle = Promise.withResolvers<void>();
      return idle.promise;
    },
    stop: () => server.stop(true),
  };
}

function captureLogs() {
  const lines: string[] = [];
  let timeouts = 0;
  let waiter: { count: number; resolve: () => void } | undefined;
  const logger = createLogger({
    service: "api",
    strict: true,
    sink: (line: string) => {
      lines.push(line);
      if (line.includes('"event":"db.request_timeout"')) timeouts++;
      if (waiter !== undefined && timeouts >= waiter.count) waiter.resolve();
    },
  });
  return {
    logger,
    events: () =>
      lines.map((line) => JSON.parse(line) as Record<string, unknown>),
    // Resolves once `count` control DB requests have ended at their deadline.
    timedOut: (count: number) => {
      if (timeouts >= count) return Promise.resolve();
      const pending = Promise.withResolvers<void>();
      waiter = { count, resolve: pending.resolve };
      return pending.promise;
    },
  };
}

async function startStalledApi(controlDbUrl: string, directory: string) {
  const logs = captureLogs();
  let requests = 0;
  const env = Env.assert({
    ...AUTH_TEST_ENV,
    PORT: "0",
    PRIVATE_PORT: "0",
    MIN_APP_VERSION: "1.2.3",
    SHUTDOWN_GRACE_MS: "2000",
    CONTROL_DB_URL: controlDbUrl,
    CONTROL_DB_AUTH_TOKEN: "synthetic",
    TENANT_DB_FILE_ROOT: directory,
  });
  let privatePort: number | undefined;
  const runtime = await startApi(
    env,
    logs.logger,
    async (_payload, signal) => {
      signal.throwIfAborted();
      throw new Error("Unexpected fixture mail");
    },
    createManualClock(1000),
    () => ({ events: new EventTarget(), stop: () => {} }),
    (app, settings) => {
      const servers = startServers(app, settings);
      privatePort = servers.private.port;
      return servers;
    },
    (options) =>
      openControlDb({ ...options, requestTimeoutMs: DEADLINE_MS }, (input) => {
        requests++;
        return fetch(input);
      }),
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
    async () => createFileTenantDbProvider(directory),
    { kind: "file" },
    tenantMigrations(EMBEDDING_DIMS),
    { oldestSchema: 1, readerVersion: 1 },
    { concurrency: 1, enqueueBatchSize: 10, canaryPercent: 1 },
    fakeEmbedder(),
  );
  if (privatePort === undefined) throw new Error("API did not listen");
  return { runtime, logs, privatePort, requests: () => requests };
}

test("the API answers readiness within the control DB deadline when the control DB stalls", async () => {
  const stalled = startStalledControlDb();
  const directory = await makeTempDir("control-db-deadline-");
  try {
    const api = await startStalledApi(stalled.url, directory);
    try {
      const started = performance.now();
      const response = await fetch(`http://127.0.0.1:${api.privatePort}/ready`);
      const elapsedMs = performance.now() - started;
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({
        kind: "not_ready",
        checks: ["control_db"],
      });
      expect(elapsedMs).toBeGreaterThanOrEqual(DEADLINE_MS - 1);
      expect(elapsedMs).toBeLessThan(DEADLINE_MS + MARGIN_MS);
    } finally {
      await api.runtime.shutdown();
    }
    // The closed client starts no request, and every one it started ends at its deadline.
    await api.logs.timedOut(api.requests());
    await stalled.idle();
    const timeout = { errorClass: "AppError", code: "control_db_timeout" };
    const events = api.logs.events();
    expect(events).toContainEqual(
      expect.objectContaining({
        event: "ready.check_failed",
        task: "control_db",
        ...timeout,
      }),
    );
    expect(events).toContainEqual(
      expect.objectContaining({
        event: "job.control_claim_failed",
        ...timeout,
      }),
    );
  } finally {
    try {
      await stalled.stop();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
});
