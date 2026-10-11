import { openControlDb } from "@server/common/control-db/client";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { systemClock } from "@server/common/platform/clock";
import { loadEnv } from "@server/common/platform/env";
import { AppError, errorFields } from "@server/common/platform/errors";
import { uuidv7 } from "@server/common/platform/ids";
import { createLogger } from "@server/common/platform/logger";
import { isBusy } from "@server/common/platform/sqlite";
import { Env } from "./env";

const logger = createLogger({ service: "api" });
const requestId = uuidv7();
const startedAt = systemClock.now();
let control: Awaited<ReturnType<typeof openControlDb>> | undefined;

logger.info("db.migration_started", { requestId });
try {
  const env = loadEnv(Env);
  control = await openControlDb({
    url: env.CONTROL_DB_URL,
    ...(env.CONTROL_DB_AUTH_TOKEN === undefined
      ? {}
      : { authToken: env.CONTROL_DB_AUTH_TOKEN }),
    logger,
  });
  const count = await migrateControlDb(control.db);
  logger.info("db.migration_succeeded", {
    requestId,
    count,
    durationMs: systemClock.now() - startedAt,
  });
} catch (error) {
  const failure =
    error instanceof AppError && error.code === "control_db_migration_failed"
      ? error.cause
      : error;
  logger.error("db.migration_failed", {
    ...errorFields(error),
    ...(isBusy(failure) ? { code: "SQLITE_BUSY" } : {}),
    requestId,
    durationMs: systemClock.now() - startedAt,
  });
  process.exitCode = 1;
} finally {
  if (control) {
    try {
      await control.close();
    } catch (error) {
      logger.error("db.close_failed", { ...errorFields(error), requestId });
      process.exitCode = 1;
    }
  }
}
