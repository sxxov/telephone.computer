import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { createTursoPlatform } from "@server/api/adapters/turso-platform";
import { systemClock } from "@server/common/platform/clock";
import { uuidv7 } from "@server/common/platform/ids";
import { createLogger } from "@server/common/platform/logger";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { createTenantPool } from "@server/common/tenant-db/pool";
import { createTursoTenantDbProvider } from "@server/common/tenant-db/turso-provider";
import { type } from "arktype";
import { expect, test } from "bun:test";
import { describeLive } from "../../../support/live";

describeLive(
  "one owned hosted tenant database",
  ["TURSO_ORGANIZATION", "TURSO_GROUP", "TURSO_GROUP_API_TOKEN"],
  () => {
    test("creates, migrates, reads and deletes exactly one owned database", async () => {
      const config = type({
        TURSO_ORGANIZATION: "string > 0",
        TURSO_GROUP: "string > 0",
        TURSO_GROUP_API_TOKEN: "string > 0",
      }).assert(process.env);
      const logger = createLogger({ service: "test", strict: true });
      const platform = createTursoPlatform(
        new URL("https://api.turso.tech/v1/"),
        {
          organization: config.TURSO_ORGANIZATION,
          group: config.TURSO_GROUP,
          managementToken: config.TURSO_GROUP_API_TOKEN,
        },
        (request) => fetch(request),
        systemClock,
        { requestTimeoutMs: 10_000, tokenTtlMinutes: 5 },
        logger,
      );
      const name = `t-${uuidv7().replaceAll("-", "")}`;
      const signal = AbortSignal.timeout(60_000);
      let owned = false;
      let pool: ReturnType<typeof createTenantPool> | undefined;
      try {
        const database = await platform.create(name, signal);
        expect(database.kind).toBe("created");
        if (database.kind !== "created")
          throw new Error(
            "Live database name collided; foreign database will not be deleted",
          );
        owned = true;
        const provider = createTursoTenantDbProvider(
          platform,
          async () => ({ name, hostname: database.database.hostname }),
          10_000,
        );
        pool = createTenantPool(
          provider,
          systemClock,
          {
            capacity: 2,
            renewBeforeMs: 60_000,
            busyTimeoutMs: 5000,
            requestTimeoutMs: 10_000,
          },
          { oldestSchema: 1, readerVersion: 1 },
          tenantMigrations(EMBEDDING_DIMS),
          logger,
        );
        expect(
          (await pool.migrate("live-owned-tenant", 1, signal)).schemaVersion,
        ).toBe(1);
        const read = await pool.read("live-owned-tenant", signal, async (db) =>
          db
            .selectFrom("schema_migrations")
            .select(["version", "min_supported"])
            .execute(),
        );
        expect(read).toEqual({
          kind: "ready",
          value: [{ version: 1, min_supported: 1 }],
        });
      } finally {
        try {
          await pool?.close();
        } finally {
          if (owned)
            expect(
              await platform.delete(name, AbortSignal.timeout(10_000)),
            ).toEqual({ kind: "deleted" });
        }
      }
      expect(await platform.inspect(name, AbortSignal.timeout(10_000))).toEqual(
        { kind: "missing" },
      );
    }, 60_000);
  },
);
