import {
  createClient,
  type Client,
  type Config,
  type InStatement,
  type ResultSet,
} from "@libsql/client";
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
  SqliteAdapter,
  type Compilable,
  type CompiledQuery,
} from "kysely";
import { LibsqlDialect } from "kysely-libsql";
import type { RelaySchema } from "./schema";

type StoreOptions = {
  /** A local `file:` URL (one process: tests and development) or a remote libSQL URL (replicas). */
  url: string;
  authToken?: string;
  busyTimeoutMs: number;
  requestTimeoutMs: number;
  logger: ReturnType<typeof createLogger>;
};
type StoreQuery = Compilable | CompiledQuery<unknown>;
/** Opens the libSQL client; tests pass one that records every statement. */
export type Connect = (config: r<Config>) => Client;

export interface RelayDb {
  readonly db: Kysely<RelaySchema>;
  run(query: r<StoreQuery>): Promise<ResultSet>;
  batch(queries: r<readonly StoreQuery[]>): Promise<ResultSet[]>;
  /** Runs a write, retrying it when another writer holds the database. */
  write<T>(fn: r<() => Promise<T>>, signal: AbortSignal): Promise<T>;
  close(): Promise<void>;
}

class TransactionalSqliteAdapter extends SqliteAdapter {
  // SQLite DDL is transactional; Kysely's SqliteAdapter reports false, so the Migrator would skip its
  // transaction and could leave a half-applied migration.
  override get supportsTransactionalDdl(): boolean {
    return true;
  }
}

class RelayDialect extends LibsqlDialect {
  override createAdapter(): SqliteAdapter {
    return new TransactionalSqliteAdapter();
  }
}

function compile(query: r<StoreQuery>): r<CompiledQuery<unknown>> {
  return "sql" in query ? query : query.compile();
}

function statement(query: r<StoreQuery>): InStatement {
  const compiled = compile(query);
  // Kysely parameters are readonly; libSQL reads them without writing.
  return { sql: compiled.sql, args: compiled.parameters } as InStatement;
}

class LibsqlRelayDb implements RelayDb {
  readonly #client: Client;
  readonly db: Kysely<RelaySchema>;
  readonly #options: r<StoreOptions>;

  constructor(client: Client, options: r<StoreOptions>) {
    this.#client = client;
    this.#options = options;
    this.db = new Kysely<RelaySchema>({
      dialect: new RelayDialect({ client }),
    });
  }

  run(query: r<StoreQuery>): Promise<ResultSet> {
    return this.#client.execute(statement(query));
  }

  batch(queries: r<readonly StoreQuery[]>): Promise<ResultSet[]> {
    return this.#client.batch(queries.map(statement), "write");
  }

  write<T>(fn: r<() => Promise<T>>, signal: AbortSignal): Promise<T> {
    return writeWithRecovery(fn, {
      logger: this.#options.logger,
      // A busy local statement can leave its connection mid-transaction (C89), so the retry gets a fresh one.
      recover: () => this.#recover(),
      signal,
    });
  }

  async configure(): Promise<void> {
    if (!this.#options.url.startsWith("file:")) return;
    // The busy timeout comes first so two processes can switch the file to WAL together.
    await this.#client.executeMultiple(
      `PRAGMA busy_timeout = ${this.#options.busyTimeoutMs}; PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;`,
    );
  }

  async #recover(): Promise<void> {
    if (!this.#options.url.startsWith("file:")) return;
    // The file client's reconnect returns a promise although the shared type says void.
    await Promise.resolve(this.#client.reconnect());
    await this.configure();
  }

  async close(): Promise<void> {
    try {
      await this.db.destroy();
    } finally {
      this.#client.close();
    }
  }
}

/** Opens the relay's registration database: the source of truth for push registrations (target §1). */
export async function openRelayDb(
  options: r<StoreOptions>,
  request: r<FetchRequest>,
  connect: r<Connect> = createClient,
): Promise<RelayDb> {
  for (const value of [options.busyTimeoutMs, options.requestTimeoutMs]) {
    if (!Number.isSafeInteger(value) || value <= 0)
      throw new RangeError("Store timeouts must be positive safe integers");
  }
  const remote = libsqlUsesFetch(options.url);
  const client = connect({
    url: options.url,
    ...(options.authToken === undefined
      ? {}
      : { authToken: options.authToken }),
    // A timeout is an unknown outcome; writes rely on unique keys and compare-and-set, never a blind retry.
    ...(remote
      ? {
          fetch: withFetchDeadline(request, {
            timeoutMs: options.requestTimeoutMs,
            code: "relay_db_timeout",
            event: "db.request_timeout",
            logger: options.logger,
          }),
        }
      : {}),
  });
  const store = new LibsqlRelayDb(client, options);
  try {
    await store.configure();
    return store;
  } catch (error) {
    try {
      await store.close();
    } catch (closeError) {
      options.logger.error("db.close_failed", errorFields(closeError));
    }
    throw new AppError("relay_db_open_failed", { cause: error });
  }
}
