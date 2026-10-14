import { sql, type Kysely } from "kysely";
import type { TenantSchema } from "../schema";
import { indexText } from "../search-text";
import { insertRows, type TenantStatement } from "./statements";

/** One memory's vector: `dims` little-endian float32 values, as `F32_BLOB` stores them. */
export type MemoryVector = {
  memoryId: string;
  model: string;
  dims: number;
  embedding: Uint8Array;
};

const HEAD = "INSERT INTO memory_vectors (memory_id, model, dims, embedding)";

function rows(vectors: readonly r<MemoryVector>[]) {
  return vectors.map((vector) => [
    vector.memoryId,
    vector.model,
    vector.dims,
    // libSQL binds the bytes as a BLOB without writing them.
    vector.embedding as Uint8Array,
  ]);
}

/**
 * New memories' vectors, in their commit batch, so a memory and its index row
 * commit or roll back together. Memories are immutable, so a vector changes
 * only when the embedding model does (`indexMemoryVectors`).
 */
export function insertMemoryVectors(
  vectors: readonly r<MemoryVector>[],
): TenantStatement[] {
  return insertRows(HEAD, rows(vectors));
}

/**
 * A backfill page's vectors: adds missing ones and replaces another model's,
 * and keeps a vector already written for this model (a concurrent commit's or
 * a retried page's). Memory history is never touched (ai-provider.md: reindex
 * separately).
 */
export function indexMemoryVectors(
  vectors: readonly r<MemoryVector>[],
): TenantStatement[] {
  return insertRows(
    HEAD,
    rows(vectors),
    ` ON CONFLICT (memory_id) DO UPDATE SET model = excluded.model,
      dims = excluded.dims, embedding = excluded.embedding
      WHERE memory_vectors.model <> excluded.model`,
  );
}

/** A memory's text and chat, as the full-text index takes them. */
type MemoryText = { memoryId: string; chatKey: string; content: string };

/**
 * Memories' full-text index rows (C105): each memory's chat and its
 * `indexText`, whose insert trigger writes the index in the same batch. A
 * memory already indexed is left as it is, so a repeated page (a backfill's
 * retry, or a commit's) writes nothing twice.
 */
export function indexMemoryText(
  memories: readonly r<MemoryText>[],
): TenantStatement[] {
  return insertRows(
    `INSERT INTO memory_fts_rows (memory_id, chat_key, body)
      SELECT column1, column2, column3 FROM (`,
    memories.map((memory) => [
      memory.memoryId,
      memory.chatKey,
      indexText(memory.content),
    ]),
    ") WHERE true ON CONFLICT (memory_id) DO NOTHING",
  );
}

/**
 * The next page of active memories missing from an index, in id order after
 * `afterId`: without a vector for `model` (`needsVector`), or without a
 * full-text row (`needsText`; memories committed before the text index
 * existed). Superseded and invalidated memories are never searched (search
 * goes through `memory_active`), so they are not indexed.
 */
export function readUnindexedMemories(
  db: Kysely<TenantSchema>,
  page: r<{ model: string; afterId: string; limit: number }>,
) {
  return db
    .selectFrom("memory_active as active")
    .innerJoin("memories as memory", "memory.id", "active.memory_id")
    .leftJoin(
      "memory_vectors as vector",
      "vector.memory_id",
      "active.memory_id",
    )
    .leftJoin("memory_fts_rows as text", "text.memory_id", "active.memory_id")
    .select([
      "memory.id",
      "memory.chat_key as chatKey",
      "memory.content",
      sql<number>`vector.memory_id IS NULL OR vector.model <> ${page.model}`.as(
        "needsVector",
      ),
      sql<number>`text.memory_id IS NULL`.as("needsText"),
    ])
    .where("active.memory_id", ">", page.afterId)
    .where((where) =>
      where.or([
        where("vector.memory_id", "is", null),
        where("vector.model", "<>", page.model),
        where("text.memory_id", "is", null),
      ]),
    )
    .orderBy("active.memory_id")
    .limit(page.limit)
    .execute();
}
