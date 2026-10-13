import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { createLocalMachines } from "@server/api/adapters/local-machines";
import { createLocalRouter } from "@server/api/adapters/local-router";
import { Env } from "@server/api/env";
import { startApi } from "@server/api/runtime";
import { startJobTicks } from "@server/api/schedulers/ticks";
import { startServers } from "@server/api/server";
import { openControlDb } from "@server/common/control-db/client";
import { loadEnv } from "@server/common/platform/env";
import { errorFields } from "@server/common/platform/errors";
import { createLogger } from "@server/common/platform/logger";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { createFileTenantDbProvider } from "@server/common/tenant-db/provider";
import { type } from "arktype";
import { fileURLToPath } from "node:url";
import { createFileClock } from "./file-clock";
import { createSeededJobRandom } from "./job-fixture";
import {
  CAPABILITY_SECRET,
  UNUSED_WORKER_LLM,
} from "./machine-manager-fixture";
import { fakeEmbedder } from "./embedder-fake";

const Options = type({
  root: "string",
  clockFile: "string",
  holdDir: "string",
  evidenceUrl: "string",
  maxMachines: "number.integer > 0",
  leaseMs: "number.integer > 0",
  sweepMs: "number.integer > 0",
  seed: "number.integer > 0",
});
export type MachineApiOptions = typeof Options.infer;

function machinePool(
  input: r<MachineApiOptions>,
  controlDbUrl: string,
  logger: r<ReturnType<typeof createLogger>>,
) {
  const machines = createLocalMachines(
    {
      root: input.root,
      entrypoint: fileURLToPath(
        new URL("./machine-worker.ts", import.meta.url),
      ),
      env: {
        EVIDENCE_URL: input.evidenceUrl,
        HOLD_DIR: input.holdDir,
        CONTROL_DB_URL: controlDbUrl,
        MACHINE_CLOCK_FILE: input.clockFile,
        JOB_LEASE_MS: String(input.leaseMs),
      },
    },
    logger,
  );
  return {
    machines,
    // The stub worker serves no stream; the router is there because the pool needs one.
    router: createLocalRouter(
      (machineId) => machines.port(machineId),
      { connectTimeoutMs: 5000 },
      logger,
    ),
    streamRetry: { startingSeconds: 1, perPoolSeconds: 5, maxSeconds: 60 },
    image: "local",
    apiPrivateUrl: "http://127.0.0.1:1",
    capabilitySecret: CAPABILITY_SECRET,
    llm: UNUSED_WORKER_LLM,
    policy: {
      maxMachines: input.maxMachines,
      // Starts and idle machines never time out unless a test moves the clock that far.
      startTimeoutMs: 3_600_000,
      idleTtlMs: 3_600_000,
      reconcileMs: 3_600_000,
      assignBatchSize: 64,
      capabilityTtlMs: 3_600_000,
      jobPort: 8080,
      guest: { cpu_kind: "shared" as const, cpus: 1, memory_mb: 1024 },
      deviceConnectTimeoutMs: 60_000,
      streamTicketTtlMs: 30_000,
      streamTicketPurgeBatch: 100,
      maxRunningHistoryJobsPerTenant: 2,
    },
  };
}

/** One API replica with local machines, a shared file clock and the stub worker. */
export async function runMachineApi() {
  const input = Options.assert(JSON.parse(process.argv[3] ?? "null"));
  const logger = createLogger({ service: "api", strict: true });
  const env = loadEnv(Env);
  if (env.TENANT_DB_PROVIDER !== "file")
    throw new Error("Machine harness requires file tenants");
  const clock = createFileClock(input.clockFile);
  const provider = await createFileTenantDbProvider(env.TENANT_DB_FILE_ROOT);
  const runtime = await startApi(
    env,
    logger,
    async (_payload, signal) => {
      signal.throwIfAborted();
    },
    clock,
    startJobTicks,
    startServers,
    openControlDb,
    {
      maxAttempts: 5,
      concurrency: 2,
      controlLeaseMs: 60_000,
      workerLeaseMs: input.leaseMs,
      sweepMs: input.sweepMs,
      retryBaseMs: 1,
      retryMaxMs: 1,
      reapBatchSize: 100,
      maxQueuedJobs: 10_000,
      claimOffsetMax: 0,
      random: createSeededJobRandom(input.seed),
    },
    async () => provider,
    { kind: "file" },
    tenantMigrations(EMBEDDING_DIMS),
    { oldestSchema: 1, readerVersion: 1 },
    { concurrency: 2, enqueueBatchSize: 100, canaryPercent: 1 },
    fakeEmbedder(),
    30_000,
    undefined,
    machinePool(input, env.CONTROL_DB_URL, logger),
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
  process.stdout.write(`${JSON.stringify({ event: "machines.test_ready" })}\n`);
}
