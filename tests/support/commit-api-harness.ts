import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { createLocalMachines } from "@server/api/adapters/local-machines";
import {
  createLocalRouter,
  streamSockets,
} from "@server/api/adapters/local-router";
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
import { fileURLToPath } from "node:url";
import { KILL_POINT_HEADER } from "./api-cluster-events";
import { createReplicaFaults } from "./api-cluster-faults";
import { createSeededJobRandom } from "./job-fixture";
import {
  CAPABILITY_SECRET,
  UNUSED_WORKER_LLM,
} from "./machine-manager-fixture";
import { fakeEmbedder } from "./embedder-fake";

const Options = type({
  "+": "reject",
  machinesRoot: "string > 0",
  /** The private origin workers call: the driver's proxy in front of every replica. */
  privateUrl: "string > 0",
  maxMachines: "number.integer > 0",
  leaseMs: "number.integer > 0",
  sweepMs: "number.integer > 0",
  maxAttempts: "number.integer > 0",
  seed: "number.integer > 0",
  workerEnv: "Record<string, string>",
  /** Pause the n-th commit this replica receives at a control call (0 on receipt, 99 after the answer). */
  "kill?": { commit: "number.integer > 0", at: "number.integer >= 0" },
});
export type CommitApiOptions = typeof Options.infer;
const COMMIT_PATH = /^\/internal\/v2\/jobs\/[^/]+\/commit$/;

function event(fields: r<Record<string, unknown>>) {
  process.stdout.write(`${JSON.stringify(fields)}\n`);
}

/** Loopback listeners; the seeded commit carries the kill-point header into the fault wrapper. */
function listen(
  faults: r<ReturnType<typeof createReplicaFaults>>,
  kill: r<NonNullable<CommitApiOptions["kill"]>> | undefined,
  logger: r<ReturnType<typeof createLogger>>,
): typeof startServers {
  let commits = 0;
  return (app) => {
    const publicServer = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (request, server) =>
        app.public.fetch(request, {
          upgrade: (upgraded, events) =>
            server.upgrade(upgraded, { data: events }),
        }),
      websocket: streamSockets,
    });
    const privateServer = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (request) => {
        if (
          kill === undefined ||
          !COMMIT_PATH.test(new URL(request.url).pathname) ||
          ++commits !== kill.commit
        )
          return app.private.fetch(request);
        const headers = new Headers(request.headers);
        headers.set(KILL_POINT_HEADER, String(kill.at));
        return faults.fetch(new Request(request, { headers }), (inner) =>
          app.private.fetch(inner),
        );
      },
    });
    logger.info("api.listening", { kind: "private", port: privateServer.port });
    return {
      public: publicServer,
      private: privateServer,
      shutdown: async () => {
        await Promise.all([publicServer.stop(true), privateServer.stop(true)]);
      },
    };
  };
}

function machinePool(
  input: r<CommitApiOptions>,
  logger: r<ReturnType<typeof createLogger>>,
) {
  const machines = createLocalMachines(
    {
      root: input.machinesRoot,
      entrypoint: fileURLToPath(new URL("./commit-worker.ts", import.meta.url)),
      env: input.workerEnv,
    },
    logger,
  );
  return {
    machines,
    router: createLocalRouter(
      (machineId) => machines.port(machineId),
      { connectTimeoutMs: 5000 },
      logger,
    ),
    streamRetry: { startingSeconds: 1, perPoolSeconds: 5, maxSeconds: 60 },
    image: "local",
    apiPrivateUrl: input.privateUrl,
    capabilitySecret: CAPABILITY_SECRET,
    llm: UNUSED_WORKER_LLM,
    policy: {
      maxMachines: input.maxMachines,
      // Real time: a machine whose worker never claimed (its API calls all failed while
      // both replicas were down) is destroyed after this, and its job assigned again.
      startTimeoutMs: 5_000,
      idleTtlMs: 3_600_000,
      reconcileMs: 3_600_000,
      assignBatchSize: 64,
      capabilityTtlMs: 3_600_000,
      jobPort: 8080,
      guest: { cpu_kind: "shared" as const, cpus: 1, memory_mb: 1024 },
      // Synthetic windows need no device; a missing one never ends the job first.
      deviceConnectTimeoutMs: 600_000,
      streamTicketTtlMs: 30_000,
      streamTicketPurgeBatch: 100,
      maxRunningHistoryJobsPerTenant: 2,
    },
  };
}

/**
 * One API replica for the commit e2e and scenario: real time, short worker
 * leases, local machines running the commit worker, and one seeded kill
 * point that pauses a commit until the driver sends SIGKILL.
 */
export async function runCommitApi() {
  const input = Options.assert(JSON.parse(process.argv[3] ?? "null"));
  const logger = createLogger({ service: "api", strict: true });
  const env = loadEnv(Env);
  if (env.TENANT_DB_PROVIDER !== "file")
    throw new Error("Commit harness requires file tenants");
  const faults = createReplicaFaults((point, calls) =>
    event({ event: "commits.paused", kind: point, count: calls }),
  );
  const provider = await createFileTenantDbProvider(env.TENANT_DB_FILE_ROOT);
  const runtime = await startApi(
    env,
    logger,
    async (_payload, signal) => {
      signal.throwIfAborted();
    },
    systemClock,
    startJobTicks,
    listen(faults, input.kill, logger),
    async (options) => faults.control(await openControlDb(options)),
    {
      maxAttempts: input.maxAttempts,
      concurrency: 2,
      controlLeaseMs: 60_000,
      workerLeaseMs: input.leaseMs,
      sweepMs: input.sweepMs,
      retryBaseMs: 1,
      retryMaxMs: 50,
      reapBatchSize: 100,
      maxQueuedJobs: 100_000,
      claimOffsetMax: 0,
      random: createSeededJobRandom(input.seed),
    },
    async () => provider,
    { kind: "file" },
    tenantMigrations(EMBEDDING_DIMS),
    { oldestSchema: 1, readerVersion: 1 },
    { concurrency: 2, enqueueBatchSize: 100, canaryPercent: 1 },
    fakeEmbedder(),
    3_600_000,
    undefined,
    machinePool(input, logger),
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
  event({ event: "commits.ready" });
}
