import { createApp } from "@telephone/api/app";
import { Env } from "@telephone/api/env";
import { startServers } from "@telephone/api/server";
import { loadEnv } from "@telephone/platform/env";
import { errorFields } from "@telephone/platform/errors";
import { createLogger } from "@telephone/platform/logger";
import { createRegistry } from "@telephone/platform/metrics";
import { readLines } from "./api-process";

const logger = createLogger({ service: "api", strict: true });
const release = Promise.withResolvers<void>();
const env = loadEnv(Env);
const app = createApp({
  env,
  logger,
  registry: createRegistry(),
  readinessTimeoutMs: env.SHUTDOWN_GRACE_MS,
  readinessChecks: [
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
  void servers.shutdown().then(
    () => process.exit(0),
    (error: unknown) => {
      logger.error("api.shutdown_failed", errorFields(error));
      process.exit(1);
    },
  );
});
void readLines(Bun.stdin.stream(), (line) => {
  if (line !== "release") throw new Error("Unknown API harness command");
  release.resolve();
}).catch((error: unknown) => {
  logger.error("api.harness_failed", errorFields(error));
  process.exit(1);
});
