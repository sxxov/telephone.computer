import { createTursoPlatform } from "@server/api/adapters/turso-platform";
import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { systemClock } from "@server/common/platform/clock";
import { uuidv7 } from "@server/common/platform/ids";
import { createLogger } from "@server/common/platform/logger";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { createTenantPool } from "@server/common/tenant-db/pool";
import { createTursoTenantDbProvider } from "@server/common/tenant-db/turso-provider";
import { type } from "arktype";
import { expect, test } from "bun:test";
import { describeLive } from "../../../support/live";
import {
  annTopK,
  indexMemories,
  measureRecall,
  topicEmbeddings,
} from "../../../support/vector-fixtures";

const TENANT = "live-vector-tenant";
// Small enough for a free hosted database, large enough that the index is a graph, not a list.
const MEMORIES = 500;

describeLive(
  "vector search on one owned hosted tenant database",
  ["TURSO_ORGANIZATION", "TURSO_GROUP", "TURSO_GROUP_API_TOKEN"],
  () => {
    test("vector_top_k returns the nearest neighbours at the production width, then the database is deleted", async () => {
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
      const signal = AbortSignal.timeout(120_000);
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
        pool = createTenantPool(
          createTursoTenantDbProvider(
            platform,
            async () => ({ name, hostname: database.database.hostname }),
            10_000,
          ),
          systemClock,
          {
            capacity: 2,
            renewBeforeMs: 60_000,
            busyTimeoutMs: 5000,
            requestTimeoutMs: 30_000,
          },
          { oldestSchema: 1, readerVersion: 1 },
          tenantMigrations(EMBEDDING_DIMS),
          logger,
        );
        await pool.migrate(TENANT, 1, signal);
        const embed = topicEmbeddings(EMBEDDING_DIMS, 20261013);
        const vectors = Array.from({ length: MEMORIES }, (_, index) =>
          embed(index),
        );
        const written = await pool.write(TENANT, signal, (_db, client) =>
          indexMemories(client, vectors, EMBEDDING_DIMS),
        );
        expect(written.kind).toBe("ready");
        if (written.kind !== "ready") throw new Error("Schema unsupported");
        const ids = written.value;
        const read = await pool.read(TENANT, signal, async (_db, client) => ({
          // A stored vector's nearest neighbour is its own memory.
          self: (await annTopK(client, vectors[42]!, 1))[0],
          ...(await measureRecall(
            client,
            Array.from({ length: 20 }, (_, query) => embed(MEMORIES + query)),
            10,
          )),
        }));
        expect(read.kind).toBe("ready");
        if (read.kind !== "ready") throw new Error("Schema unsupported");
        expect(read.value.self).toBe(ids[42]);
        expect(read.value.recall).toBeGreaterThanOrEqual(0.9);
        logger.info("vectors.recall", {
          kind: "top_10_hosted",
          count: MEMORIES,
          state: read.value.recall.toFixed(3),
          durationMs: Math.round(read.value.annMs),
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
    }, 180_000);
  },
);
