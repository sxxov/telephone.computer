import { Env } from "@server/api/env";
import { startApi } from "@server/api/runtime";
import { startJobTicks } from "@server/api/schedulers/ticks";
import type { startServers } from "@server/api/server";
import { openControlDb } from "@server/common/control-db/client";
import { systemClock } from "@server/common/platform/clock";
import { loadEnv } from "@server/common/platform/env";
import { errorFields } from "@server/common/platform/errors";
import { createLogger } from "@server/common/platform/logger";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { createFileTenantDbProvider } from "@server/common/tenant-db/provider";
import { type } from "arktype";
import { appendFileSync } from "node:fs";
import { fakeEmbedder } from "./embedder-fake";
import { createSeededJobRandom } from "./job-fixture";

const Options = type({
  "+": "reject",
  dims: "number.integer > 0",
  seed: "number.integer > 0",
  leaseMs: "number.integer > 0",
  /** Where this incarnation appends the texts of every embed request it got an answer for. */
  countsFile: "string > 0",
  /** SIGKILL itself right after its n-th page write, before the job records the page. */
  "killAfterPage?": "number.integer > 0",
  /** SIGKILL itself on its n-th embed request, before the request is answered. */
  "killBeforeCall?": "number.integer > 0",
});
export type EmbedApiOptions = typeof Options.infer;
const Line = type({ event: "string" });

function die(): void {
  process.kill(process.pid, "SIGKILL");
}

/** Loopback listeners on free ports; the backfill needs no requests, only a running API. */
const listen: typeof startServers = (app) => {
  const publicServer = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => app.public.fetch(request),
  });
  const privateServer = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => app.private.fetch(request),
  });
  return {
    public: publicServer,
    private: privateServer,
    shutdown: async () => {
      await Promise.all([publicServer.stop(true), privateServer.stop(true)]);
    },
  };
};

/**
 * One API replica for the backfill e2e: real time, short control leases, one
 * control job at a time (so its own seeded kill lands at an exact point of the
 * page it is running), and the production gateway on a fake embeddings
 * transport that records what it answered.
 */
export async function runEmbedApi() {
  const input = Options.assert(JSON.parse(process.argv[3] ?? "null"));
  let pages = 0;
  const logger = createLogger({
    service: "api",
    strict: true,
    sink: (line: string) => {
      process.stdout.write(line);
      if (
        Line.assert(JSON.parse(line)).event === "embed.backfill_page" &&
        ++pages === input.killAfterPage
      )
        die();
    },
  });
  let calls = 0;
  const embedder = fakeEmbedder(
    input.dims,
    (texts) => {
      if (++calls === input.killBeforeCall) die();
      appendFileSync(input.countsFile, `${JSON.stringify(texts)}\n`);
    },
    logger,
  );
  const env = loadEnv(Env);
  if (env.TENANT_DB_PROVIDER !== "file")
    throw new Error("Embed harness requires file tenants");
  const provider = await createFileTenantDbProvider(env.TENANT_DB_FILE_ROOT);
  const runtime = await startApi(
    env,
    logger,
    async (_payload, signal) => {
      signal.throwIfAborted();
    },
    systemClock,
    startJobTicks,
    listen,
    openControlDb,
    {
      maxAttempts: 20,
      concurrency: 1,
      controlLeaseMs: input.leaseMs,
      workerLeaseMs: input.leaseMs,
      sweepMs: 50,
      retryBaseMs: 1,
      retryMaxMs: 50,
      reapBatchSize: 100,
      maxQueuedJobs: 1000,
      claimOffsetMax: 0,
      random: createSeededJobRandom(input.seed),
    },
    async () => provider,
    { kind: "file" },
    tenantMigrations(input.dims),
    { oldestSchema: 1, readerVersion: 1 },
    { concurrency: 1, enqueueBatchSize: 100, canaryPercent: 1 },
    embedder,
  );
  process.once("SIGTERM", () => {
    void runtime.shutdown().then(
      () => process.exit(0),
      (error: unknown) => {
        logger.error("api.shutdown_failed", errorFields(error));
        process.exit(1);
      },
    );
  });
  logger.info("embed.harness_ready", {});
}
