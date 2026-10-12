import { createClient, type Client, type InStatement } from "@libsql/client";
import { AppError, errorFields } from "@server/common/platform/errors";
import {
  withFetchDeadline,
  type FetchRequest,
} from "@server/common/platform/fetch-deadline";
import type { createLogger } from "@server/common/platform/logger";
import {
  libsqlUsesFetch,
  writeWithRecovery,
} from "@server/common/platform/sqlite";
import {
  Kysely,
  type Compilable,
  type CompiledQuery,
  type RawBuilder,
} from "kysely";
import { ControlDbDialect } from "./dialect";
import { serializeLocalClient } from "./local-client";
import {
  CONTROL_DB_BUSY_TIMEOUT_MS,
  CONTROL_DB_REQUEST_TIMEOUT_MS,
} from "./limits";
import type { ControlSchema } from "./schema";

type ControlDbOptions = {
  url: string;
  authToken?: string;
  busyTimeoutMs?: number;
  requestTimeoutMs?: number;
  logger: ReturnType<typeof createLogger>;
};
type ControlQuery = Compilable | RawBuilder<unknown> | CompiledQuery<unknown>;
type WriteRetryOptions = Omit<
  Parameters<typeof writeWithRecovery>[1],
  "recover" | "signal"
>;

export interface ControlResult {
  readonly rows: readonly Record<string, unknown>[];
  readonly rowsAffected: number;
}

export interface ControlDb {
  readonly db: Kysely<ControlSchema>;
  run(query: r<ControlQuery>): Promise<ControlResult>;
  batch(queries: r<readonly ControlQuery[]>): Promise<readonly ControlResult[]>;
  withWriteRetry<T>(
    fn: r<() => Promise<T>>,
    signal: AbortSignal,
    options?: r<WriteRetryOptions>,
  ): Promise<T>;
  close(): Promise<void>;
}

function deadlineFetch(
  options: r<ControlDbOptions>,
  request: r<FetchRequest>,
): FetchRequest | undefined {
  const timeoutMs = options.requestTimeoutMs ?? CONTROL_DB_REQUEST_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0)
    throw new RangeError("Request timeout must be a positive safe integer");
  if (!libsqlUsesFetch(options.url)) return undefined;
  // A timeout is an unknown outcome; callers rely on CAS and unique keys, never a retry.
  return withFetchDeadline(request, {
    timeoutMs,
    code: "control_db_timeout",
    event: "db.request_timeout",
    logger: options.logger,
  });
}

function isLocal(options: r<ControlDbOptions>): boolean {
  return options.url.startsWith("file:");
}

// Settings each local connection carries; libSQL opens a replacement connection without them.
function connectionPragmas(options: r<ControlDbOptions>): string {
  const busyTimeout = options.busyTimeoutMs ?? CONTROL_DB_BUSY_TIMEOUT_MS;
  return `PRAGMA busy_timeout = ${busyTimeout}; PRAGMA foreign_keys = ON;`;
}

function connect(
  options: r<ControlDbOptions>,
  request: r<FetchRequest> | undefined,
) {
  const libsql = createClient({
    url: options.url,
    ...(options.authToken === undefined
      ? {}
      : { authToken: options.authToken }),
    ...(request === undefined ? {} : { fetch: request }),
  });
  const client = isLocal(options)
    ? serializeLocalClient(libsql, (local) =>
        local.executeMultiple(connectionPragmas(options)),
      )
    : libsql;
  const db = new Kysely<ControlSchema>({
    dialect: new ControlDbDialect({ client }),
  });
  return { client, db };
}

class ControlDbClient implements ControlDb {
  readonly #client: Client;
  readonly #db: Kysely<ControlSchema>;
  readonly #options: r<ControlDbOptions>;

  private constructor(
    options: r<ControlDbOptions>,
    request: r<FetchRequest> | undefined,
  ) {
    this.#options = options;
    const connected = connect(options, request);
    this.#client = connected.client;
    this.#db = connected.db;
  }

  static async open(
    options: r<ControlDbOptions>,
    request: r<FetchRequest> = fetch,
  ): Promise<ControlDb> {
    const busyTimeout = options.busyTimeoutMs ?? CONTROL_DB_BUSY_TIMEOUT_MS;
    if (!Number.isSafeInteger(busyTimeout) || busyTimeout < 0)
      throw new RangeError("Busy timeout must be a nonnegative safe integer");
    const control = new ControlDbClient(
      options,
      deadlineFetch(options, request),
    );
    try {
      await control.#configure();
      return control;
    } catch (error) {
      try {
        await control.close();
      } catch (closeError) {
        options.logger.error("db.close_failed", errorFields(closeError));
      }
      throw new AppError("control_db_open_failed", { cause: error });
    }
  }

  get db(): Kysely<ControlSchema> {
    return this.#db;
  }

  run(query: r<ControlQuery>) {
    const compiled = this.#compile(query);
    // Kysely parameters are readonly; libSQL consumes them without mutation.
    return this.#client.execute({
      sql: compiled.sql,
      args: compiled.parameters,
    } as InStatement);
  }

  batch(queries: r<readonly ControlQuery[]>) {
    const statements = queries.map((query) => {
      const compiled = this.#compile(query);
      return { sql: compiled.sql, args: compiled.parameters };
    });
    // The native API consumes Kysely's readonly argument arrays without writing.
    return this.#client.batch(statements as InStatement[], "write");
  }

  #compile(query: r<ControlQuery>) {
    if ("sql" in query) return query;
    return "isRawBuilder" in query ? query.compile(this.db) : query.compile();
  }

  withWriteRetry<T>(
    fn: r<() => Promise<T>>,
    signal: AbortSignal,
    options: r<WriteRetryOptions> = {},
  ): Promise<T> {
    return writeWithRecovery(fn, {
      ...options,
      logger: options.logger ?? this.#options.logger,
      // A local client replaces a busy connection as the failure settles (C89, see
      // serializeLocalClient); a remote client keeps no connection state to recover.
      recover: () => Promise.resolve(),
      signal,
    });
  }

  async close(): Promise<void> {
    try {
      await this.#db.destroy();
    } finally {
      this.#client.close();
    }
  }

  // The busy timeout comes first so two replicas can switch the file to WAL together.
  async #configure(): Promise<void> {
    if (!isLocal(this.#options)) return;
    await this.#client.executeMultiple(
      `${connectionPragmas(this.#options)} PRAGMA journal_mode = WAL;`,
    );
  }
}

export const openControlDb = ControlDbClient.open;
