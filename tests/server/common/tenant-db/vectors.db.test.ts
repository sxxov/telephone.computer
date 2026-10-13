import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { createLogger } from "@server/common/platform/logger";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { expect, test } from "bun:test";
import { syntheticVector } from "../../../support/embedder-fake";
import { makeTenantDb } from "../../../support/tenant-db-fixture";
import {
  annTopK,
  exactTopK,
  indexMemories,
  measureRecall,
  topicEmbeddings,
} from "../../../support/vector-fixtures";

test("vector_top_k returns the nearest neighbours on a local libSQL file", async () => {
  const dims = 8;
  const tenant = await makeTenantDb(tenantMigrations(dims));
  try {
    const vectors = Array.from({ length: 200 }, (_, index) =>
      Float32Array.from(syntheticVector(`memory ${index}`, dims)),
    );
    const ids = await tenant.write((_db, client) =>
      indexMemories(client, vectors, dims),
    );
    await tenant.read(async (_db, client) => {
      // A stored vector's nearest neighbour is its own memory.
      expect((await annTopK(client, vectors[17]!, 1))[0]).toBe(ids[17]);
      for (let query = 0; query < 10; query++) {
        const vector = Float32Array.from(
          syntheticVector(`query ${query}`, dims),
        );
        expect(await annTopK(client, vector, 5)).toEqual(
          await exactTopK(client, vector, 5),
        );
      }
    });
  } finally {
    await tenant.cleanup();
  }
});

test("on 5,000 synthetic memories at the production width, recall@10 against exact vector_distance_cos is at least 0.9", async () => {
  const tenant = await makeTenantDb(tenantMigrations(EMBEDDING_DIMS));
  try {
    const embed = topicEmbeddings(EMBEDDING_DIMS, 20261013);
    const count = 5000;
    const started = performance.now();
    await tenant.write((_db, client) =>
      indexMemories(
        client,
        Array.from({ length: count }, (_, index) => embed(index)),
        EMBEDDING_DIMS,
      ),
    );
    const insertMs = performance.now() - started;
    const measured = await tenant.read(async (_db, client) => {
      const queries = Array.from({ length: 100 }, (_, query) =>
        embed(count + query),
      );
      const bytes = await client.execute(
        `SELECT (SELECT sum(length(embedding)) FROM memory_vectors) AS vectors,
          (SELECT sum(length(data)) FROM memory_vectors_ann_shadow) AS ann`,
      );
      return {
        ...(await measureRecall(client, queries, 10)),
        vectorBytes: Number(bytes.rows[0]!.vectors),
        annBytes: Number(bytes.rows[0]!.ann),
      };
    });
    const logger = createLogger({ service: "test", strict: true });
    logger.info("vectors.recall", {
      kind: "top_10",
      count,
      state: measured.recall.toFixed(3),
      durationMs: Math.round(measured.annMs * 100) / 100,
    });
    logger.info("vectors.bytes_per_memory", {
      count,
      kind: "vector_and_index",
      bytes: Math.round((measured.vectorBytes + measured.annBytes) / count),
    });
    logger.info("vectors.bytes_per_memory", {
      count,
      kind: "index",
      bytes: Math.round(measured.annBytes / count),
    });
    logger.info("vectors.insert", { count, durationMs: Math.round(insertMs) });
    expect(measured.recall).toBeGreaterThanOrEqual(0.9);
  } finally {
    await tenant.cleanup();
  }
}, 180_000);
