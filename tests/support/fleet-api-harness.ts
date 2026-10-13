import { Env } from "@server/api/env";
import { startApi } from "@server/api/runtime";
import type { startServers } from "@server/api/server";
import {
  openControlDb,
  type ControlDb,
} from "@server/common/control-db/client";
import type { Clock } from "@server/common/platform/clock";
import { loadEnv } from "@server/common/platform/env";
import { errorFields } from "@server/common/platform/errors";
import { createLogger } from "@server/common/platform/logger";
import {
  createFileTenantDbProvider,
  type TenantDbProvider,
} from "@server/common/tenant-db/provider";
import { type } from "arktype";
import { readLines } from "./api-process";
import { createManualClock } from "./clock";
import { createSeededJobRandom } from "./job-fixture";
import {
  nextTenantMigrations,
  tenantReaderRange,
} from "./tenant-migration-lists";
import { fakeEmbedder } from "./embedder-fake";

const Options = type({
  count: "number.integer > 0",
  now: "number.integer >= 0",
  hold: "boolean",
  seed: "number.integer > 0",
});
const Command = type({
  command: "'release_canary' | 'release_remainder' | 'tick'",
  "now?": "number.integer >= 0",
});

function send(
  record: r<{
    event: string;
    tenantId?: string;
    phase?: string;
    count?: number;
  }>,
) {
  process.stdout.write(`${JSON.stringify(record)}\n`);
}

function createPausedProvider(
  file: r<TenantDbProvider>,
  observer: ControlDb,
  input: r<typeof Options.infer>,
  wait: r<(phase: "canary" | "remainder") => Promise<void>>,
) {
  return {
    async resolve(tenantId: string, access: "read" | "write") {
      const target = await file.resolve(tenantId, access);
      if (access !== "write") return target;
      const cohort =
        Number(tenantId.slice(-4)) < Math.max(1, Math.ceil(input.count / 100));
      const phase = cohort ? "canary" : "remainder";
      const leased = await observer.db
        .selectFrom("jobs")
        .select(({ fn }) => fn.countAll<number>().as("count"))
        .where("kind", "=", "migrate_tenant")
        .where("state", "=", "leased")
        .executeTakeFirstOrThrow();
      send({ event: "fleet.test_open", tenantId, phase, count: leased.count });
      if (input.hold) {
        send({
          event: "fleet.test_held",
          tenantId,
          phase,
          count: leased.count,
        });
        await wait(phase);
      }
      return target;
    },
  };
}

// Binds the public listener to 127.0.0.1, where the test sends its requests. On macOS a port-0
// listener on all interfaces can be given a port that another process already holds on
// 127.0.0.1, and the test's request then reaches that process and never gets an answer.
function listenOnLoopback(
  logger: r<ReturnType<typeof createLogger>>,
): typeof startServers {
  return (app, settings) => {
    const publicServer = Bun.serve({
      hostname: "127.0.0.1",
      port: settings.PORT,
      fetch: (request) => app.public.fetch(request),
    });
    const privateServer = Bun.serve({
      hostname: settings.PRIVATE_HOST,
      port: settings.PRIVATE_PORT,
      fetch: (request) => app.private.fetch(request),
    });
    logger.info("api.listening", { kind: "public", port: publicServer.port });
    logger.info("api.listening", { kind: "private", port: privateServer.port });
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
}

function startFleetApi(
  env: r<Env>,
  logger: r<ReturnType<typeof createLogger>>,
  clock: Clock,
  ticks: EventTarget,
  stopTicks: r<() => void>,
  provider: r<TenantDbProvider>,
  seed: number,
) {
  return startApi(
    env,
    logger,
    async (_payload, signal) => {
      signal.throwIfAborted();
    },
    clock,
    () => ({ events: ticks, stop: stopTicks }),
    listenOnLoopback(logger),
    openControlDb,
    {
      maxAttempts: 5,
      concurrency: 8,
      controlLeaseMs: 100,
      workerLeaseMs: 100,
      sweepMs: 1,
      retryBaseMs: 1,
      retryMaxMs: 1,
      reapBatchSize: 1000,
      maxQueuedJobs: 2000,
      claimOffsetMax: 0,
      random: createSeededJobRandom(seed),
    },
    async () => provider,
    { kind: "file" },
    nextTenantMigrations,
    tenantReaderRange,
    { concurrency: 8, enqueueBatchSize: 100, canaryPercent: 1 },
    fakeEmbedder(),
  );
}

export async function runFleetApi() {
  const input = Options.assert(JSON.parse(process.argv[3] ?? "null"));
  const clock = createManualClock(input.now);
  const ticks = new EventTarget();
  const canary = Promise.withResolvers<void>();
  const remainder = Promise.withResolvers<void>();
  let ticking = true;
  const logger = createLogger({
    service: "api",
    strict: true,
    sink: (line: string) => {
      process.stdout.write(line);
      const event = type({ event: "string" }).assert(JSON.parse(line));
      if (event.event === "job.complete" && ticking)
        queueMicrotask(() => ticks.dispatchEvent(new Event("tick")));
    },
  });
  const env = loadEnv(Env);
  if (env.TENANT_DB_PROVIDER !== "file")
    throw new Error("Fleet harness requires file tenants");
  const file = await createFileTenantDbProvider(env.TENANT_DB_FILE_ROOT);
  const observer = await openControlDb({ url: env.CONTROL_DB_URL, logger });
  const provider = createPausedProvider(file, observer, input, (phase) =>
    phase === "canary" ? canary.promise : remainder.promise,
  );
  const runtime = await startFleetApi(
    env,
    logger,
    clock,
    ticks,
    () => {
      ticking = false;
    },
    provider,
    input.seed,
  );
  process.once("SIGTERM", () => {
    canary.resolve();
    remainder.resolve();
    void runtime
      .shutdown()
      .finally(() => observer.close())
      .then(
        () => process.exit(0),
        (error: unknown) => {
          logger.error("api.shutdown_failed", errorFields(error));
          process.exit(1);
        },
      );
  });
  void readLines(Bun.stdin.stream(), (line) => {
    const command = Command.assert(JSON.parse(line));
    if (command.command === "release_canary") canary.resolve();
    if (command.command === "release_remainder") remainder.resolve();
    if (command.command === "tick") {
      if (command.now === undefined)
        throw new Error("A tick requires its clock time");
      clock.set(command.now);
      if (ticking) ticks.dispatchEvent(new Event("tick"));
    }
  }).catch((error: unknown) => {
    logger.error("api.harness_failed", errorFields(error));
    process.exit(1);
  });
  send({ event: "fleet.test_ready" });
}
