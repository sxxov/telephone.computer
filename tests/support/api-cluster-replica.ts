import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { Env } from "@server/api/env";
import type { MailSender } from "@server/api/mail/smtp";
import { startApi } from "@server/api/runtime";
import type { startServers } from "@server/api/server";
import { openControlDb } from "@server/common/control-db/client";
import { loadEnv } from "@server/common/platform/env";
import { errorFields } from "@server/common/platform/errors";
import { createLogger } from "@server/common/platform/logger";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { createFileTenantDbProvider } from "@server/common/tenant-db/provider";
import {
  ClusterCommand,
  ClusterReplicaOptions,
  sendClusterEvent,
} from "./api-cluster-events";
import { createReplicaFaults } from "./api-cluster-faults";
import { createManualClock } from "./clock";
import { createSeededJobRandom } from "./job-fixture";
import { fakeEmbedder } from "./embedder-fake";

type Faults = ReturnType<typeof createReplicaFaults>;

// The driver acknowledges each captured mail, as an SMTP server answers 250 before a send resolves.
function createMailbox() {
  const pending = new Map<number, () => void>();
  let sequence = 0;
  const deliver: MailSender = async (payload, signal) => {
    signal.throwIfAborted();
    const id = sequence++;
    const acknowledged = Promise.withResolvers<void>();
    pending.set(id, acknowledged.resolve);
    const abort = () => acknowledged.reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    sendClusterEvent({ event: "mail", id, payload });
    try {
      await acknowledged.promise;
    } finally {
      signal.removeEventListener("abort", abort);
      pending.delete(id);
    }
  };
  return {
    deliver,
    acknowledge: (id: number) => {
      pending.get(id)?.();
      pending.delete(id);
    },
  };
}

// Like the other API harnesses, the listeners bind 127.0.0.1 exactly: a wildcard listener
// on a shared machine can be shadowed by another process bound to the same loopback port.
function listenWithFaults(
  faults: r<Faults>,
  logger: r<ReturnType<typeof createLogger>>,
  bound: r<(port: number) => void>,
) {
  const listen: typeof startServers = (app) => {
    const publicServer = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (request) =>
        faults.fetch(request, (inner) => app.public.fetch(inner)),
    });
    const privateServer = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (request) => app.private.fetch(request),
    });
    const port = publicServer.port;
    if (port === undefined) throw new Error("Cluster replica did not bind TCP");
    logger.info("api.listening", { kind: "public", port });
    logger.info("api.listening", { kind: "private", port: privateServer.port });
    bound(port);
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
  return listen;
}

export async function runClusterReplica() {
  const input = ClusterReplicaOptions.assert(
    JSON.parse(process.argv[3] ?? "null"),
  );
  const clock = createManualClock(input.now);
  const ticks = new EventTarget();
  const logger = createLogger({ service: "api", strict: true });
  const env = loadEnv(Env);
  if (env.TENANT_DB_PROVIDER !== "file")
    throw new Error("Cluster replica requires file tenants");
  const root = env.TENANT_DB_FILE_ROOT;
  const faults = createReplicaFaults((point, calls) =>
    sendClusterEvent({ event: "paused", point, calls }),
  );
  const mailbox = createMailbox();
  let port: number | undefined;
  const runtime = await startApi(
    env,
    logger,
    faults.mail(mailbox.deliver),
    clock,
    () => ({ events: ticks, stop: () => {} }),
    listenWithFaults(faults, logger, (bound) => {
      port = bound;
    }),
    async (options) => faults.control(await openControlDb(options)),
    {
      // Production attempts, concurrency, queue bound and claim spread; the driver owns time.
      maxAttempts: 8,
      concurrency: 4,
      maxQueuedJobs: 10000,
      reapBatchSize: 100,
      claimOffsetMax: 8,
      controlLeaseMs: input.leaseMs,
      workerLeaseMs: input.leaseMs,
      sweepMs: 1,
      retryBaseMs: 10,
      retryMaxMs: 100,
      random: createSeededJobRandom(input.seed),
    },
    () => createFileTenantDbProvider(root),
    { kind: "file" },
    tenantMigrations(EMBEDDING_DIMS),
    { oldestSchema: 1, readerVersion: 1 },
    { concurrency: 8, enqueueBatchSize: 100, canaryPercent: 1 },
    fakeEmbedder(),
    input.lockTtlMs,
  );
  process.on("message", (message: unknown) => {
    const command = ClusterCommand.assert(message);
    if (command.kind === "mail_ack") {
      mailbox.acknowledge(command.id);
      return;
    }
    if (command.kind === "arm_mail") faults.armMail(command.point);
    else {
      clock.set(command.now);
      // The marker orders this tick before the claim it triggers in the log stream.
      logger.info("cluster.tick", { count: command.id });
      ticks.dispatchEvent(new Event("tick"));
    }
    sendClusterEvent({ event: "done", id: command.id });
  });
  process.once("SIGTERM", () => {
    void runtime.shutdown().then(
      () => process.exit(0),
      (error: unknown) => {
        logger.error("api.shutdown_failed", errorFields(error));
        process.exit(1);
      },
    );
  });
  if (port === undefined) throw new Error("Cluster replica did not listen");
  sendClusterEvent({ event: "ready", port });
}
