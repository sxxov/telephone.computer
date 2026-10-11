import { createApp } from "@telephone/api/app";
import { Env } from "@telephone/api/env";
import { startServers } from "@telephone/api/server";
import { openControlDb } from "@telephone/control-db/client";
import { loadEnv } from "@telephone/platform/env";
import { errorFields } from "@telephone/platform/errors";
import { createLogger } from "@telephone/platform/logger";
import { createRegistry } from "@telephone/platform/metrics";
import { sql } from "kysely";
import { readLines } from "./api-process";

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
