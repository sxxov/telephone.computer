import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { createTenantPool } from "@server/common/tenant-db/pool";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { createFileTenantDbProvider } from "@server/common/tenant-db/provider";
import { createTursoTenantDbProvider } from "@server/common/tenant-db/turso-provider";
import { rm } from "node:fs/promises";
import { makeTempDir } from "./tmp";
import { makeTursoPlatformFixture } from "./turso-platform-fixture";

export async function makeTursoProviderFixture() {
  const root = await makeTempDir("telephone-computer-turso-provider-");
  const fixture = makeTursoPlatformFixture();
  const pools: ReturnType<typeof createTenantPool>[] = [];
  try {
    const file = await createFileTenantDbProvider(root);
    const created = await fixture.platform.create(
      "t-synthetic",
      AbortSignal.timeout(5000),
    );
    if (created.kind !== "created")
      throw new Error("Synthetic database was not created");
    const remote = createTursoTenantDbProvider(
      fixture.platform,
      async () => ({
        name: created.database.name,
        hostname: created.database.hostname,
      }),
      1000,
    );
    const provider = {
      resolve: async (tenantId: string, access: "read" | "write") => ({
        ...(await remote.resolve(tenantId, access)),
        url: (await file.resolve(tenantId, access)).url,
      }),
    };
    const makePool = () => {
      const pool = createTenantPool(
        provider,
        fixture.clock,
        {
          capacity: 4,
          renewBeforeMs: 60_000,
          busyTimeoutMs: 0,
          requestTimeoutMs: 10_000,
        },
        { oldestSchema: 1, readerVersion: 1 },
        tenantMigrations(EMBEDDING_DIMS),
        fixture.logger,
      );
      pools.push(pool);
      return pool;
    };
    return {
      ...fixture,
      file,
      remote,
      makePool,
      hostname: created.database.hostname,
      cleanup: async () => {
        try {
          await Promise.all(pools.map((pool) => pool.close()));
        } finally {
          await fixture.cleanup();
          await rm(root, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    await fixture.cleanup();
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}
