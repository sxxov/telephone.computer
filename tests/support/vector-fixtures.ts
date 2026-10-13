import type { Client } from "@libsql/client";
import { vectorBytes } from "@server/common/memory/vectors";
import { insertMemoryVectors } from "@server/common/tenant-db/queries/memory-index";
import { insertMemories } from "@server/common/tenant-db/queries/memories";
import { runTenantBatch } from "@server/common/tenant-db/queries/statements";
import { syntheticMemories } from "./memory-seed";

const MODEL = "text-embedding-3-small";

/** Writes memories with their vectors, a page per batch, as commits do. */
export async function indexMemories(
  client: Client,
  vectors: readonly r<Float32Array>[],
  dims: number,
): Promise<string[]> {
  const memories = syntheticMemories("memory", vectors.length);
  for (let start = 0; start < memories.length; start += 250) {
    const page = memories.slice(start, start + 250);
    await runTenantBatch(client, [
      ...insertMemories(page),
      ...insertMemoryVectors(
        page.map((memory, index) => ({
          memoryId: memory.id,
          model: MODEL,
          dims,
          embedding: vectorBytes(vectors[start + index]!),
        })),
      ),
    ]);
  }
  return memories.map((memory) => memory.id);
}

export async function annTopK(
  client: Client,
  query: r<Float32Array>,
  k: number,
) {
  const result = await client.execute({
    sql: `SELECT vector.memory_id FROM vector_top_k('memory_vectors_ann', ?, ?) AS hit
      JOIN memory_vectors AS vector ON vector.rowid = hit.id`,
    args: [vectorBytes(query), k],
  });
  return result.rows.map((row) => String(row.memory_id));
}

export async function exactTopK(
  client: Client,
  query: r<Float32Array>,
  k: number,
) {
  const result = await client.execute({
    sql: `SELECT memory_id FROM memory_vectors
      ORDER BY vector_distance_cos(embedding, ?), memory_id LIMIT ?`,
    args: [vectorBytes(query), k],
  });
  return result.rows.map((row) => String(row.memory_id));
}

/** A seeded standard normal sampler (xorshift32 and Box-Muller). */
function normals(seed: number) {
  let state = seed >>> 0 || 1;
  const uniform = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return (state + 1) / 4294967297;
  };
  return () =>
    Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
}

/**
 * Synthetic memory embeddings shaped like text embeddings: 64 topics in a
 * 32-dimensional latent space, each memory its topic plus noise, mapped into
 * `dims` dimensions by one fixed random projection with a little isotropic
 * noise, and normalized (sentence embeddings have a low intrinsic dimension).
 */
export function topicEmbeddings(dims: number, seed: number) {
  const normal = normals(seed);
  const latent = 32;
  const projection = Array.from({ length: dims }, () =>
    Float32Array.from({ length: latent }, normal),
  );
  const topics = Array.from({ length: 64 }, () =>
    Float32Array.from({ length: latent }, normal),
  );
  return (index: number): Float32Array => {
    const topic = topics[index % topics.length]!;
    const point = topic.map((value) => value + 0.7 * normal());
    const vector = Float32Array.from(projection, (row) => {
      let sum = 0;
      for (let k = 0; k < latent; k++) sum += row[k]! * point[k]!;
      return sum + 0.3 * normal();
    });
    const norm = Math.hypot(...vector);
    return vector.map((value) => value / norm);
  };
}

/** Recall@k of `vector_top_k` against the exact cosine ranking, and the mean ANN query time. */
export async function measureRecall(
  client: Client,
  queries: readonly r<Float32Array>[],
  k: number,
) {
  let found = 0;
  let annMs = 0;
  for (const query of queries) {
    const before = performance.now();
    const approximate = await annTopK(client, query, k);
    annMs += performance.now() - before;
    const exact = new Set(await exactTopK(client, query, k));
    found += approximate.filter((id) => exact.has(id)).length;
  }
  return {
    recall: found / (queries.length * k),
    annMs: annMs / queries.length,
  };
}
