import type { Client, InStatement } from "@libsql/client";
import { createClient } from "@libsql/client/http";
import type { ControlDb } from "@server/common/control-db/client";
import { ControlDbDialect } from "@server/common/control-db/dialect";
import type { ControlSchema } from "@server/common/control-db/schema";
import { AppError, errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import { writeWithRecovery } from "@server/common/platform/sqlite";
import { Kysely } from "kysely";

type Options = {
  url: string;
  authToken: string;
  queryTimeoutMs: number;
  logger: ReturnType<typeof createLogger>;
};

class LibsqlRemoteControlDb implements ControlDb {
  readonly db: Kysely<ControlSchema>;
  readonly #client: Client;
  readonly #logger: r<ReturnType<typeof createLogger>>;

  constructor(client: Client, logger: r<ReturnType<typeof createLogger>>) {
    this.#client = client;
    this.#logger = logger;
    this.db = new Kysely<ControlSchema>({
      dialect: new ControlDbDialect({ client }),
    });
  }

  #compile(query: Parameters<ControlDb["run"]>[0]) {
    if ("sql" in query) return query;
    return "isRawBuilder" in query ? query.compile(this.db) : query.compile();
  }

  run(query: Parameters<ControlDb["run"]>[0]) {
    const compiled = this.#compile(query);
    // libSQL reads Kysely's readonly bind array without writing it.
    return this.#client.execute({
      sql: compiled.sql,
      args: compiled.parameters,
    } as InStatement);
  }

  batch(queries: Parameters<ControlDb["batch"]>[0]) {
    const statements = queries.map((query) => {
      const compiled = this.#compile(query);
      return { sql: compiled.sql, args: compiled.parameters };
    });
    // The SDK consumes bind arrays without mutation; preserve the caller's parameters.
    return this.#client.batch(statements as InStatement[], "write");
  }

  withWriteRetry<T>(
    work: r<() => Promise<T>>,
    signal: AbortSignal,
    options: Parameters<ControlDb["withWriteRetry"]>[2] = {},
  ): Promise<T> {
    return writeWithRecovery(work, {
      ...options,
      logger: options.logger ?? this.#logger,
      // Remote libSQL has no local native handle to recover, matching the production opener.
      recover: () => Promise.resolve(),
      signal,
    });
  }

  async close(): Promise<void> {
    try {
      await this.db.destroy();
    } finally {
      this.#client.close();
    }
  }
}

export async function openLibsqlRemoteControlDb(
  options: r<Options>,
  request: r<(request: Request) => Promise<Response>> = fetch,
): Promise<ControlDb> {
  if (
    !Number.isSafeInteger(options.queryTimeoutMs) ||
    options.queryTimeoutMs <= 0
  )
    throw new RangeError(
      "libSQL request timeout must be a positive safe integer",
    );
  const client = createClient({
    url: options.url,
    authToken: options.authToken,
    fetch: (input: Request) =>
      request(
        new Request(input, {
          signal: AbortSignal.any([
            input.signal,
            AbortSignal.timeout(options.queryTimeoutMs),
          ]),
        }),
      ),
  });
  try {
    const control = new LibsqlRemoteControlDb(client, options.logger);
    // Initialize Kysely's driver even when the fixture closes before its first query.
    await control.db.connection().execute(() => Promise.resolve());
    return control;
  } catch (error) {
    try {
      client.close();
    } catch (closeError) {
      options.logger.error("db.close_failed", errorFields(closeError));
    }
    throw new AppError("libsql_remote_open_failed", { cause: error });
  }
}
