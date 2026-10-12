import { connect } from "@tursodatabase/serverless";
import type { ControlDb } from "@server/common/control-db/client";
import type { Clock } from "@server/common/platform/clock";
import { AppError, errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import { openTursoDriverControlDb } from "./turso-client";
import { TursoDriver } from "./turso-driver";

type Options = {
  url: string;
  authToken: string;
  queryTimeoutMs: number;
  transactionMode: "exclusive" | "concurrent";
  logger: ReturnType<typeof createLogger>;
};

async function openRemote(options: r<Options>, clock: Clock) {
  if (
    !Number.isSafeInteger(options.queryTimeoutMs) ||
    options.queryTimeoutMs <= 0
  )
    throw new RangeError("Turso query timeout must be a positive safe integer");
  const started = clock.now();
  const connection = connect({
    url: options.url,
    authToken: options.authToken,
    defaultQueryTimeout: options.queryTimeoutMs,
  });
  try {
    await connection.exec("PRAGMA foreign_keys = ON");
    options.logger.info("db.connection_opened", {
      kind: "turso_mvcc_remote",
      durationMs: clock.now() - started,
    });
    return connection;
  } catch (error) {
    try {
      await connection.close();
    } catch (closeError) {
      options.logger.error("db.close_failed", errorFields(closeError));
    }
    throw new AppError("turso_remote_open_failed", { cause: error });
  }
}

export async function openServerlessControlDb(
  options: r<Options>,
  clock: Clock,
): Promise<ControlDb> {
  const driver = new TursoDriver(
    await openRemote(options, clock),
    () => openRemote(options, clock),
    options.transactionMode,
  );
  return openTursoDriverControlDb(driver, options.logger);
}
