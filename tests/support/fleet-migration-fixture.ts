import { migrateControlDb } from "@server/common/control-db/migrate";
import { createTenantPool } from "@server/common/tenant-db/pool";
import { createFileTenantDbProvider } from "@server/common/tenant-db/provider";
import { rm } from "node:fs/promises";
import { createManualClock } from "./clock";
import { makeControlDb } from "./control-db-fixture";
import { previousTenantMigrations } from "./tenant-migration-lists";
import { makeTempDir } from "./tmp";

export async function makeFleetDb(count: number) {
  const fixture = await makeControlDb();
  const root = await makeTempDir("telephone-computer-tenant-fleet-");
  const clock = createManualClock(1000);
  const provider = await createFileTenantDbProvider(root);
  const pool = createTenantPool(
    provider,
    clock,
    {
      capacity: 8,
      renewBeforeMs: 60_000,
      busyTimeoutMs: 5000,
      requestTimeoutMs: 10_000,
    },
    { oldestSchema: 1, readerVersion: 1 },
    previousTenantMigrations,
    fixture.logger,
  );
  const signal = AbortSignal.timeout(count > 20 ? 150_000 : 50_000);
  const ids = Array.from(
    { length: count },
    (_, index) => `tenant-${String(index).padStart(4, "0")}`,
  );
  try {
    await migrateControlDb(fixture.control.db);
    if (ids.length > 0)
      await fixture.control.batch([
        fixture.control.db
          .insertInto("tenants")
          .values(
            ids.map((id) => ({
              user_id: id,
              db_name: id,
              db_host: null,
              schema_version: 1,
              state: "ready" as const,
            })),
          )
          .compile(),
      ]);
    for (let offset = 0; offset < ids.length; offset += 8)
      await Promise.all(
        ids.slice(offset, offset + 8).map((id) => pool.migrate(id, 1, signal)),
      );
    await pool.close();
    return {
      ...fixture,
      root,
      clock,
      provider,
      signal,
      ids,
      cleanup: async () => {
        try {
          await pool.close();
          await fixture.cleanup();
        } finally {
          await rm(root, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    try {
      await pool.close();
      await fixture.cleanup();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
    throw error;
  }
}
