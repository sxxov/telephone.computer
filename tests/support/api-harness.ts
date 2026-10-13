import { createApp } from "@server/api/app";
import { Env } from "@server/api/env";
import { startServers } from "@server/api/server";
import { openControlDb } from "@server/common/control-db/client";
import { loadEnv } from "@server/common/platform/env";
import { errorFields } from "@server/common/platform/errors";
import { createLogger } from "@server/common/platform/logger";
import { createRegistry } from "@server/common/platform/metrics";
import { sql } from "kysely";
import { runClusterReplica } from "./api-cluster-replica";
import { runCommitApi } from "./commit-api-harness";
import { runEmbedApi } from "./embed-api-harness";
import { readLines } from "./api-process";
import { runFleetApi } from "./fleet-api-harness";
import { runMachineApi } from "./machine-api-harness";

if (process.argv[2] === "fleet") {
  await runFleetApi();
} else if (process.argv[2] === "machines") {
  await runMachineApi();
} else if (process.argv[2] === "cluster") {
  await runClusterReplica();
} else if (process.argv[2] === "commits") {
  await runCommitApi();
} else if (process.argv[2] === "embed") {
  await runEmbedApi();
} else {
  const logger = createLogger({ service: "api", strict: true });
  const release = Promise.withResolvers<void>();
  const env = loadEnv(Env);
  const control = await openControlDb({
    url: env.CONTROL_DB_URL,
    ...(env.CONTROL_DB_AUTH_TOKEN === undefined
      ? {}
      : { authToken: env.CONTROL_DB_AUTH_TOKEN }),
    logger,
  });
  let closePromise: Promise<void> | undefined;
  function closeControlDb() {
    return (closePromise ??= control.close());
  }
  const app = createApp({
    env,
    logger,
    registry: createRegistry(),
    readinessTimeoutMs: env.SHUTDOWN_GRACE_MS,
    readinessChecks: [
      {
        name: "control_db",
        run: async (signal) => {
          signal.throwIfAborted();
          await control.run(sql`SELECT 1`);
          signal.throwIfAborted();
        },
      },
      {
        name: "slow",
        run: () => {
          logger.info("api.ready_started", {});
          return release.promise;
        },
      },
    ],
  });
  const servers = startServers(app, env);
  process.once("SIGTERM", () => {
    logger.info("api.shutdown_started", {});
    void servers
      .shutdown()
      .finally(closeControlDb)
      .then(
        () => process.exit(0),
        (error: unknown) => {
          logger.error("api.shutdown_failed", errorFields(error));
          process.exit(1);
        },
      );
  });
  void readLines(Bun.stdin.stream(), (line) => {
    if (line === "release") {
      release.resolve();
      return;
    }
    if (line !== "close_control_db")
      throw new Error("Unknown API harness command");
    void closeControlDb().then(
      () => logger.info("api.control_db_closed", {}),
      (error: unknown) => {
        logger.error("api.harness_failed", errorFields(error));
        process.exit(1);
      },
    );
  }).catch((error: unknown) => {
    logger.error("api.harness_failed", errorFields(error));
    process.exit(1);
  });
}
