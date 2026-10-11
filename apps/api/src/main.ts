import { openControlDb } from "@telephone/control-db/client";
import { loadEnv } from "@telephone/platform/env";
import { errorFields } from "@telephone/platform/errors";
import { createLogger } from "@telephone/platform/logger";
import { createRegistry } from "@telephone/platform/metrics";
import { sql } from "kysely";
import { createApp } from "./app";
import { Env } from "./env";
import { startServers } from "./server";

const logger = createLogger({ service: "api" });
let control: Awaited<ReturnType<typeof openControlDb>> | undefined;

try {
  const env = loadEnv(Env);
  const db = await openControlDb({
    url: env.CONTROL_DB_URL,
    ...(env.CONTROL_DB_AUTH_TOKEN === undefined
      ? {}
      : { authToken: env.CONTROL_DB_AUTH_TOKEN }),
    logger,
  });
  control = db;
  const registry = createRegistry();
  const app = createApp({
    env,
    logger,
    registry,
    readinessChecks: [
      {
        name: "control_db",
        run: async (signal: AbortSignal) => {
          signal.throwIfAborted();
          await sql`SELECT 1`.execute(db.db);
          signal.throwIfAborted();
        },
      },
    ],
  });
  const servers = startServers(app, env);
  process.once("SIGTERM", () => {
    void servers
      .shutdown()
      .finally(() => db.close())
      .then(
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
  if (control) {
    try {
      await control.close();
    } catch (closeError) {
      logger.error("api.shutdown_failed", errorFields(closeError));
    }
  }
}
