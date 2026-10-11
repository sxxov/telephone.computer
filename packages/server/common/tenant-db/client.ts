import { createClient, type Client } from "@libsql/client";
import { AppError, errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import { isBusy } from "@server/common/platform/sqlite";
import { Kysely, sql } from "kysely";
import { LibsqlDialect } from "kysely-libsql";
import type { TenantAccess, TenantConnection } from "./provider";
import type { TenantSchema } from "./schema";

class TenantClient {
  readonly db: Kysely<TenantSchema>;
  readonly client: Client;
  readonly expiresAt: number;
  readonly file: boolean;
  #users = 0;
  #retired = false;
  #drained: Promise<void> = Promise.resolve();
  #release: () => void = () => undefined;
  #closing: Promise<void> | undefined;
  #admission: Promise<boolean> | undefined;

  constructor(connection: r<TenantConnection>) {
    this.client = createClient({
      url: connection.url,
      ...(connection.authToken === undefined
        ? {}
        : { authToken: connection.authToken }),
    });
    this.db = new Kysely<TenantSchema>({
      dialect: new LibsqlDialect({ client: this.client }),
    });
    this.expiresAt = connection.expiresAt;
    this.file = connection.url.startsWith("file:");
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

  admitted(
    range: r<{ oldestSchema: number; readerVersion: number }>,
  ): Promise<boolean> {
    this.#admission ??= this.#checkSchema(range);
    return this.#admission;
  }

  async #checkSchema(
    range: r<{ oldestSchema: number; readerVersion: number }>,
  ): Promise<boolean> {
    const table = await sql<{
      count: number;
    }>`SELECT COUNT(*) AS count FROM sqlite_master
      WHERE type = 'table' AND name = 'schema_migrations'`.execute(this.db);
    if (table.rows[0]?.count === 0) return false;
    const row = await this.db
      .selectFrom("schema_migrations")
      .select(["version", "min_supported"])
      .orderBy("version", "desc")
      .limit(1)
      .executeTakeFirst();
    return (
      row !== undefined &&
      range.oldestSchema <= row.version &&
      row.min_supported <= range.readerVersion
    );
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
  access: TenantAccess,
  busyTimeoutMs: number,
  logger: r<ReturnType<typeof createLogger>>,
) {
  const tenant = new TenantClient(connection);
  try {
    if (tenant.file) {
      await tenant.client.executeMultiple(
        `${access === "write" ? "PRAGMA journal_mode = WAL;" : ""} PRAGMA busy_timeout = ${busyTimeoutMs}; PRAGMA foreign_keys = ON; ${access === "read" ? "PRAGMA query_only = ON;" : ""}`,
      );
    }
    return tenant;
  } catch (error) {
    try {
      await tenant.close();
    } catch (closeError) {
      logger.error("tenant.close_failed", errorFields(closeError));
    }
    if (isBusy(error)) throw error;
    throw new AppError("tenant_db_open_failed", { cause: error });
  }
}
