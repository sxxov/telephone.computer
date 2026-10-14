import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import type { Client } from "@libsql/client";
import { createLogger } from "@server/common/platform/logger";
import {
  tenantMigrations,
  type TenantMigration,
} from "@server/common/tenant-db/migrate";
import { createTenantPool } from "@server/common/tenant-db/pool";
import { createFileTenantDbProvider } from "@server/common/tenant-db/provider";
import type { TenantSchema } from "@server/common/tenant-db/schema";
import type { Kysely } from "kysely";
import { rm } from "node:fs/promises";
import { createManualClock } from "./clock";
import { makeTempDir } from "./tmp";

type Work<T> = (db: Kysely<TenantSchema>, client: Client) => Promise<T>;

export async function makeTenantDb(
  migrations: r<readonly TenantMigration[]> = tenantMigrations(EMBEDDING_DIMS),
  range: r<{ oldestSchema: number; readerVersion: number }> = {
    oldestSchema: 1,
    readerVersion: 1,
  },
  /** The schema the tenant is migrated to; the newest in `migrations` by default. */
  version: number = migrations.at(-1)?.version ?? 1,
) {
  const directory = await makeTempDir("telephone-computer-tenant-db-");
  const clock = createManualClock(100_000);
  const lines: string[] = [];
  const logger = createLogger({
    service: "test",
    strict: true,
    sink: (line: string) => {
      lines.push(line);
    },
  });
  const provider = await createFileTenantDbProvider(directory);
  const pool = createTenantPool(
    provider,
    clock,
    {
      capacity: 4,
      renewBeforeMs: 60_000,
      busyTimeoutMs: 5000,
      requestTimeoutMs: 10_000,
    },
    range,
    migrations,
    logger,
  );
  const signal = AbortSignal.timeout(15_000);
  try {
    await pool.migrate("tenant-1", version, signal);
    return {
      directory,
      provider,
      pool,
      clock,
      logger,
      lines,
      signal,
      async read<T>(work: r<Work<T>>) {
        const result = await pool.read("tenant-1", signal, work);
        if (result.kind !== "ready")
          throw new Error("Tenant schema must be supported");
        return result.value;
      },
      async write<T>(work: r<Work<T>>) {
        const result = await pool.write("tenant-1", signal, work);
        if (result.kind !== "ready")
          throw new Error("Tenant schema must be supported");
        return result.value;
      },
      async cleanup() {
        try {
          await pool.close();
        } finally {
          await rm(directory, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    try {
      await pool.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
    throw error;
  }
}

/** The newest tenant schema version, which commits and memory writes need. */
export const LATEST_TENANT_SCHEMA =
  tenantMigrations(EMBEDDING_DIMS).at(-1)!.version;

/** Creates and migrates file tenant DBs under `root`, as provisioning would. */
export async function migrateFileTenants(
  root: string,
  tenantIds: readonly string[],
  version: number = LATEST_TENANT_SCHEMA,
) {
  const pool = createTenantPool(
    await createFileTenantDbProvider(root),
    createManualClock(0),
    {
      capacity: 4,
      renewBeforeMs: 0,
      busyTimeoutMs: 5000,
      requestTimeoutMs: 10_000,
    },
    { oldestSchema: 1, readerVersion: 1 },
    tenantMigrations(EMBEDDING_DIMS),
    createLogger({ service: "test", strict: true, sink: () => {} }),
  );
  try {
    for (const tenantId of tenantIds)
      await pool.migrate(tenantId, version, AbortSignal.timeout(15_000));
  } finally {
    await pool.close();
  }
}
