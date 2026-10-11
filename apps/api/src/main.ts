import { loadEnv } from "@telephone/platform/env";
import { errorFields } from "@telephone/platform/errors";
import { createLogger } from "@telephone/platform/logger";
import { createRegistry } from "@telephone/platform/metrics";
import { createApp } from "./app";
import { Env } from "./env";
import { startServers } from "./server";

const logger = createLogger({ service: "api" });

try {
  const env = loadEnv(Env);
  const registry = createRegistry();
  const app = createApp({ env, logger, registry, readinessChecks: [] });
  const servers = startServers(app, env);
  process.once("SIGTERM", () => {
    void servers.shutdown().then(
      () => process.exit(0),
      (error: unknown) => {
        logger.error("api.shutdown_failed", errorFields(error));
        process.exit(1);
      },
    );
  });
} catch (error) {
  logger.error("api.startup_failed", errorFields(error));
  process.exitCode = 1;
}
