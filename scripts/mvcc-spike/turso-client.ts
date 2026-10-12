import { Database } from "@tursodatabase/database";
import type {
  ControlDb,
  ControlResult,
} from "@server/common/control-db/client";
import { CONTROL_DB_BUSY_TIMEOUT_MS } from "@server/common/control-db/limits";
import type { ControlSchema } from "@server/common/control-db/schema";
import type { Clock } from "@server/common/platform/clock";
import { AppError, errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import { writeWithRecovery } from "@server/common/platform/sqlite";
import { Kysely } from "kysely";
import { TursoDialect } from "./turso-dialect";
import { TursoDriver } from "./turso-driver";

type Options = {
  path: string;
  transactionMode: "exclusive" | "concurrent";
  busyTimeoutMs?: number;
  logger: ReturnType<typeof createLogger>;
};

async function openNative(options: r<Options>, clock: Clock) {
  const started = clock.now();
  const timeout = options.busyTimeoutMs ?? CONTROL_DB_BUSY_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeout) || timeout < 0)
    throw new RangeError(
      "Turso busy timeout must be a nonnegative safe integer",
    );
  const native = new Database(options.path, { timeout });
  try {
    await native.connect();
    await native.exec(
      "PRAGMA journal_mode = 'mvcc'; PRAGMA foreign_keys = ON;",
    );
    options.logger.info("db.connection_opened", {
      kind: "turso_mvcc",
      durationMs: clock.now() - started,
    });
    return native;
  } catch (error) {
    try {
      await native.close();
    } catch (closeError) {
      options.logger.error("db.close_failed", errorFields(closeError));
    }
    throw new AppError("turso_open_failed", { cause: error });
  }
}

class TursoControlDb implements ControlDb {
  readonly db: Kysely<ControlSchema>;
  readonly #driver: TursoDriver;
  readonly #logger: r<ReturnType<typeof createLogger>>;

  constructor(driver: TursoDriver, logger: r<ReturnType<typeof createLogger>>) {
    this.#driver = driver;
    this.#logger = logger;
    this.db = new Kysely<ControlSchema>({ dialect: new TursoDialect(driver) });
  }

  #compile(query: Parameters<ControlDb["run"]>[0]) {
    if ("sql" in query) return query;
    return "isRawBuilder" in query ? query.compile(this.db) : query.compile();
  }

  async run(query: Parameters<ControlDb["run"]>[0]): Promise<ControlResult> {
    return (await this.#driver.batch([this.#compile(query)]))[0]!;
  }

  batch(queries: Parameters<ControlDb["batch"]>[0]) {
    return this.#driver.batch(queries.map((query) => this.#compile(query)));
  }

  withWriteRetry<T>(
    work: r<() => Promise<T>>,
    signal: AbortSignal,
    options: Parameters<ControlDb["withWriteRetry"]>[2] = {},
  ): Promise<T> {
    return writeWithRecovery(work, {
      ...options,
      logger: options.logger ?? this.#logger,
      recover: () => this.#driver.recover(),
      signal,
    });
  }

  async close(): Promise<void> {
    await this.db.destroy();
  }
}

export async function openTursoControlDb(
  options: r<Options>,
  clock: Clock,
): Promise<ControlDb> {
  const driver = new TursoDriver(
    await openNative(options, clock),
    () => openNative(options, clock),
    options.transactionMode,
  );
  return openTursoDriverControlDb(driver, options.logger);
}

export async function openTursoDriverControlDb(
  driver: TursoDriver,
  logger: r<ReturnType<typeof createLogger>>,
): Promise<ControlDb> {
  try {
    const control = new TursoControlDb(driver, logger);
    // Initialize Kysely's resource owner so destroy also closes a never-queried database.
    await control.db.connection().execute(() => Promise.resolve());
    return control;
  } catch (error) {
    try {
      await driver.destroy();
    } catch (closeError) {
      logger.error("db.close_failed", errorFields(closeError));
    }
    throw new AppError("turso_control_db_open_failed", { cause: error });
  }
}
