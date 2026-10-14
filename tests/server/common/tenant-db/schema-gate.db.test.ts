import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { createLogger } from "@server/common/platform/logger";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { createTenantPool } from "@server/common/tenant-db/pool";
import { expect, test } from "bun:test";
import { createManualClock } from "../../../support/clock";
import {
  LATEST_TENANT_SCHEMA,
  makeTenantDb,
} from "../../../support/tenant-db-fixture";

const LIMITS = {
  capacity: 4,
  renewBeforeMs: 60_000,
  busyTimeoutMs: 5000,
  requestTimeoutMs: 10_000,
};

test("a pool reads an older tenant but writes only from its write version, without running the write's work", async () => {
  const tenant = await makeTenantDb(
    tenantMigrations(EMBEDDING_DIMS),
    { oldestSchema: 1, readerVersion: LATEST_TENANT_SCHEMA },
    1,
  );
  // The previous release's pool, which writes from version 1.
  const previous = createTenantPool(
    tenant.provider,
    tenant.clock,
    LIMITS,
    { oldestSchema: 1, readerVersion: LATEST_TENANT_SCHEMA, writerVersion: 1 },
    tenantMigrations(EMBEDDING_DIMS),
    tenant.logger,
  );
  try {
    let ran = 0;
    const work = () => {
      ran += 1;
      return Promise.resolve("written");
    };
    const count = (db: Parameters<Parameters<typeof tenant.read>[0]>[0]) =>
      db.selectFrom("memories").select("id").execute();
    expect(await tenant.pool.read("tenant-1", tenant.signal, count)).toEqual({
      kind: "ready",
      value: [],
    });
    expect(await tenant.pool.write("tenant-1", tenant.signal, work)).toEqual({
      kind: "schema_migrating",
    });
    expect(ran).toBe(0);
    expect(tenant.lines.join("\n")).toContain(
      '"event":"tenant.schema_migrating"',
    );
    expect(await previous.write("tenant-1", tenant.signal, work)).toEqual({
      kind: "ready",
      value: "written",
    });
    // Another replica migrates the tenant; this pool's cached client reads its schema again.
    await previous.migrate("tenant-1", LATEST_TENANT_SCHEMA, tenant.signal);
    expect(await tenant.pool.write("tenant-1", tenant.signal, work)).toEqual({
      kind: "ready",
      value: "written",
    });
    expect(ran).toBe(2);
  } finally {
    await previous.close();
    await tenant.cleanup();
  }
});

test("a write version outside the read range is refused", () => {
  for (const writerVersion of [0, 3, 1.5])
    expect(() =>
      createTenantPool(
        {
          resolve: () => Promise.reject(new Error("unused")),
        },
        createManualClock(0),
        LIMITS,
        { oldestSchema: 1, readerVersion: 2, writerVersion },
        tenantMigrations(EMBEDDING_DIMS),
        createLogger({ service: "test", strict: true, sink: () => {} }),
      ),
    ).toThrow(RangeError);
});
