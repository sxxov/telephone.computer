import { createClient, type Client, type InStatement } from "@libsql/client";
import { AppError, errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import { writeWithRecovery } from "@server/common/platform/sqlite";
import {
  Kysely,
  type Compilable,
  type CompiledQuery,
  type RawBuilder,
} from "kysely";
import { ControlDbDialect } from "./dialect";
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
type ControlDbRequest = (request: Request) => Promise<Response>;
type ControlQuery = Compilable | RawBuilder<unknown> | CompiledQuery<unknown>;
type WriteRetryOptions = Omit<
  Parameters<typeof writeWithRecovery>[1],
  "recover" | "signal"
>;

// libSQL sends these over HTTP through `fetch`; its WebSocket transport takes no fetch, so it cannot carry the deadline.
const DEADLINE_SCHEMES: ReadonlySet<string> = new Set([
  "libsql",
  "https",
  "http",
]);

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
  request: r<ControlDbRequest>,
): ControlDbRequest | undefined {
  const timeoutMs = options.requestTimeoutMs ?? CONTROL_DB_REQUEST_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0)
    throw new RangeError("Request timeout must be a positive safe integer");
  const scheme = /^([a-z][a-z\d+.-]*):/i.exec(options.url)?.[1]?.toLowerCase();
  if (scheme === undefined || scheme === "file") return undefined;
  if (!DEADLINE_SCHEMES.has(scheme))
    throw new RangeError(
      "Remote control DB URLs must be libsql, https or http",
    );
  return async (input: Request) => {
    const timeout = AbortSignal.timeout(timeoutMs);
    try {
      const response = await request(
        new Request(input, {
          signal: AbortSignal.any([input.signal, timeout]),
        }),
      );
      // Read the body under the same deadline; libSQL buffers the whole body anyway.
      return new Response(await response.arrayBuffer(), response);
    } catch (error) {
      if (!timeout.aborted) throw error;
      // The server may still commit, so the outcome is unknown; callers rely on CAS and unique keys, never a retry here.
      options.logger.error("db.request_timeout", {
        ...errorFields(error),
        durationMs: timeoutMs,
      });
      throw new AppError("control_db_timeout", { cause: error });
    }
  };
}

function connect(
  options: r<ControlDbOptions>,
  request: r<ControlDbRequest> | undefined,
) {
  const client = createClient({
    url: options.url,
    ...(options.authToken === undefined
      ? {}
      : { authToken: options.authToken }),
    ...(request === undefined ? {} : { fetch: request }),
  });
  const db = new Kysely<ControlSchema>({
    dialect: new ControlDbDialect({ client }),
  });
  return { client, db };
}

class ControlDbClient implements ControlDb {
  #client: Client;
  #db: Kysely<ControlSchema>;
  readonly #options: r<ControlDbOptions>;

  private constructor(
    options: r<ControlDbOptions>,
    request: r<ControlDbRequest> | undefined,
  ) {
    this.#options = options;
    ({ client: this.#client, db: this.#db } = connect(options, request));
  }

  static async open(
    options: r<ControlDbOptions>,
    request: r<ControlDbRequest> = fetch,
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
      recover: () => this.#recover(),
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

  async #configure(): Promise<void> {
    if (!this.#options.url.startsWith("file:")) return;
    const busyTimeout =
      this.#options.busyTimeoutMs ?? CONTROL_DB_BUSY_TIMEOUT_MS;
    await this.#client.executeMultiple(
      `PRAGMA journal_mode = WAL; PRAGMA busy_timeout = ${busyTimeout}; PRAGMA foreign_keys = ON;`,
    );
  }

  async #recover(): Promise<void> {
    if (!this.#options.url.startsWith("file:")) return;
    await this.close();
    // Only a local file client is recreated, and it never takes a fetch.
    ({ client: this.#client, db: this.#db } = connect(
      this.#options,
      undefined,
    ));
    await this.#configure();
  }
}

export const openControlDb = ControlDbClient.open;
