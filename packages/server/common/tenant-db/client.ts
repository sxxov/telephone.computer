import { createClient, type Client } from "@libsql/client";
import { AppError, errorFields } from "@server/common/platform/errors";
import {
  withFetchDeadline,
  type FetchRequest,
} from "@server/common/platform/fetch-deadline";
import type { createLogger } from "@server/common/platform/logger";
import { isBusy, libsqlUsesFetch } from "@server/common/platform/sqlite";
import { Kysely, sql } from "kysely";
import { LibsqlDialect } from "kysely-libsql";
import type { TenantAccess, TenantConnection } from "./provider";
import type { TenantSchema } from "./schema";

/** A tenant DB's schema: its newest migration and that migration's `min_supported` (C114). */
export type TenantSchemaVersion = { version: number; minSupported: number };
type TenantClientOptions = {
  tenantId: string;
  access: TenantAccess;
  busyTimeoutMs: number;
  requestTimeoutMs: number;
  logger: ReturnType<typeof createLogger>;
};

class TenantClient {
  readonly db: Kysely<TenantSchema>;
  readonly client: Client;
  readonly expiresAt: number;
  readonly file: boolean;
  readonly #connection: r<TenantConnection>;
  readonly #options: r<TenantClientOptions>;
  readonly #request: r<FetchRequest> | undefined;
  #users = 0;
  #retired = false;
  #drained: Promise<void> = Promise.resolve();
  #release: () => void = () => undefined;
  #closing: Promise<void> | undefined;
  #schema: Promise<TenantSchemaVersion | undefined> | undefined;

  constructor(
    connection: r<TenantConnection>,
    options: r<TenantClientOptions>,
    request: r<FetchRequest>,
  ) {
    this.#connection = connection;
    this.#options = options;
    this.#request = libsqlUsesFetch(connection.url) ? request : undefined;
    const shared = this.#connect(undefined);
    this.client = shared.client;
    this.db = shared.db;
    this.expiresAt = connection.expiresAt;
    this.file = connection.url.startsWith("file:");
  }

  #connect(signal: AbortSignal | undefined) {
    // libSQL takes no per-request signal, so a remote client bounds every request through its `fetch`.
    const request =
      this.#request === undefined
        ? undefined
        : withFetchDeadline(this.#request, {
            timeoutMs: this.#options.requestTimeoutMs,
            code: "tenant_db_timeout",
            event: "tenant.request_timeout",
            logger: this.#options.logger,
            fields: {
              tenantId: this.#options.tenantId,
              kind: this.#options.access,
            },
            ...(signal === undefined ? {} : { signal }),
          });
    const client = createClient({
      url: this.#connection.url,
      ...(this.#connection.authToken === undefined
        ? {}
        : { authToken: this.#connection.authToken }),
      ...(request === undefined ? {} : { fetch: request }),
    });
    const db = new Kysely<TenantSchema>({
      dialect: new LibsqlDialect({ client }),
    });
    return { client, db };
  }

  // Handles for one pool call. A remote call gets its own client, so its requests also end when `signal` aborts.
  scope(signal: AbortSignal) {
    if (this.#request === undefined)
      return { db: this.db, client: this.client, close: () => undefined };
    const scoped = this.#connect(signal);
    return {
      ...scoped,
      // The scoped Kysely holds nothing beyond the client it was given.
      close: () => {
        scoped.client.close();
      },
    };
  }

  pin(): boolean {
    if (this.#retired) return false;
    if (this.#users === 0) {
      this.#drained = new Promise((resolve: r<() => void>) => {
        this.#release = resolve;
      });
    }
    this.#users++;
    return true;
  }

  release(): void {
    this.#users--;
    if (this.#users === 0) this.#release();
  }

  /**
   * The tenant's newest migration (its version and the lowest reader it
   * supports), read once per client: the pool retires its clients when it
   * migrates. `fresh` reads it again, for a write waiting on another
   * replica's migration. Undefined before the first migration.
   */
  schema(fresh = false): Promise<TenantSchemaVersion | undefined> {
    if (fresh || this.#schema === undefined) this.#schema = this.#readSchema();
    return this.#schema;
  }

  async #readSchema(): Promise<TenantSchemaVersion | undefined> {
    const table = await sql<{
      count: number;
    }>`SELECT COUNT(*) AS count FROM sqlite_master
      WHERE type = 'table' AND name = 'schema_migrations'`.execute(this.db);
    if (table.rows[0]?.count === 0) return undefined;
    const row = await this.db
      .selectFrom("schema_migrations")
      .select(["version", "min_supported"])
      .orderBy("version", "desc")
      .limit(1)
      .executeTakeFirst();
    return row === undefined
      ? undefined
      : { version: row.version, minSupported: row.min_supported };
  }

  close(): Promise<void> {
    this.#retired = true;
    this.#closing ??= this.#drained.then(async () => {
      try {
        await this.db.destroy();
      } finally {
        this.client.close();
      }
    });
    return this.#closing;
  }
}

export async function openTenantClient(
  connection: r<TenantConnection>,
  options: r<TenantClientOptions>,
  request: r<FetchRequest>,
) {
  const tenant = new TenantClient(connection, options, request);
  try {
    if (tenant.file) {
      await tenant.client.executeMultiple(
        `${options.access === "write" ? "PRAGMA journal_mode = WAL;" : ""} PRAGMA busy_timeout = ${options.busyTimeoutMs}; PRAGMA foreign_keys = ON; ${options.access === "read" ? "PRAGMA query_only = ON;" : ""}`,
      );
    }
    return tenant;
  } catch (error) {
    try {
      await tenant.close();
    } catch (closeError) {
      options.logger.error("tenant.close_failed", errorFields(closeError));
    }
    if (isBusy(error)) throw error;
    throw new AppError("tenant_db_open_failed", { cause: error });
  }
}
