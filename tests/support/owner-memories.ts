import type { Client } from "@libsql/client";
import { vectorBytes } from "@server/common/memory/vectors";
import { createLogger } from "@server/common/platform/logger";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { createTenantPool } from "@server/common/tenant-db/pool";
import { createFileTenantDbProvider } from "@server/common/tenant-db/provider";
import type { TenantSchema } from "@server/common/tenant-db/schema";
import type { Kysely } from "kysely";
import { createManualClock } from "./clock";
import { insertMemoryVectors } from "@server/common/tenant-db/queries/memory-index";
import {
  insertCitations,
  insertMemories,
} from "@server/common/tenant-db/queries/memories";
import {
  insertSourceMessages,
  sourceRefId,
} from "@server/common/tenant-db/queries/sources";
import { runTenantBatch } from "@server/common/tenant-db/queries/statements";
import { memoryContentOf, memoryIdOf } from "./memory-seed";

export const EMBEDDING_MODEL = "text-embedding-3-small";

/** One memory to seed: its chat, its vector and the model it is indexed with. */
export type OwnerMemory = {
  id: string;
  chatKey: string;
  vector: Float32Array;
  model?: string;
};

/** Who said a seeded memory (an opaque ref); seeded memories name no subject. */
export function speakerOf(id: string): string {
  return `speaker-${id}`;
}

/** The one source message a seeded memory cites. */
export function citationOf(id: string) {
  return {
    sourceMessageId: `message-${id}`,
    revision: "original",
    sentAt: "2026-10-01T00:00:30.000Z",
  };
}

/** `count` memories spread over `chatKeys` in turn, with vectors from `vectorOf`. */
export function ownerMemories(
  count: number,
  chatKeys: readonly string[],
  vectorOf: (index: number) => Float32Array,
  prefix = "memory",
): OwnerMemory[] {
  return Array.from({ length: count }, (_, index) => ({
    id: memoryIdOf(prefix, index),
    chatKey: chatKeys[index % chatKeys.length]!,
    vector: vectorOf(index),
  }));
}

function statements(page: readonly r<OwnerMemory>[], dims: number) {
  return [
    ...page.flatMap((memory) =>
      insertSourceMessages(memory.chatKey, [
        {
          ...citationOf(memory.id),
          senderRef: "b".repeat(64),
          contentDigest: "d".repeat(64),
        },
      ]),
    ),
    ...insertMemories(
      page.map((memory) => ({
        id: memory.id,
        chatKey: memory.chatKey,
        content: memoryContentOf(memory.id),
        subjectRef: null,
        speakerRef: speakerOf(memory.id),
        sourceStartAt: "2026-10-01T00:00:00.000Z",
        sourceEndAt: "2026-10-01T00:01:00.000Z",
        extractionKey: "e".repeat(64),
        modelRev: "synthetic-model",
        promptRev: "synthetic-prompt",
        createdAt: 1000,
      })),
    ),
    ...insertMemoryVectors(
      page.map((memory) => ({
        memoryId: memory.id,
        model: memory.model ?? EMBEDDING_MODEL,
        dims,
        embedding: vectorBytes(memory.vector),
      })),
    ),
    ...insertCitations(
      page.map((memory) => {
        const citation = citationOf(memory.id);
        return {
          memoryId: memory.id,
          sourceRefId: sourceRefId(
            memory.chatKey,
            citation.sourceMessageId,
            citation.revision,
          ),
        };
      }),
    ),
  ];
}

/** Writes memories with a citation and a vector each, a page per batch, as commits do. */
export async function seedOwnerMemories(
  client: Client,
  memories: readonly r<OwnerMemory>[],
  dims: number,
): Promise<void> {
  for (let start = 0; start < memories.length; start += 250)
    await runTenantBatch(
      client,
      statements(memories.slice(start, start + 250), dims),
    );
}

/** Cosine distance in double precision: the test's independent ranking oracle. */
function cosineDistance(a: r<Float32Array>, b: r<Float32Array>): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [index, value] of a.entries()) {
    dot += value * b[index]!;
    normA += value * value;
    normB += b[index]! * b[index]!;
  }
  return 1 - dot / Math.sqrt(normA * normB);
}

/** The exact top `k` of `memories` for `query`: ids in ascending cosine distance. */
export function exactRanking(
  memories: readonly r<OwnerMemory>[],
  query: r<Float32Array>,
  k: number,
): string[] {
  return memories
    .map((memory) => ({
      id: memory.id,
      distance: cosineDistance(memory.vector, query),
    }))
    .sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id))
    .slice(0, k)
    .map((memory) => memory.id);
}

/** Uniform random unit vectors (full rank, no clusters): the hard case for an ANN index. */
export function isotropicEmbeddings(dims: number, seed: number) {
  let state = seed >>> 0 || 1;
  const next = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 0x80000000 - 1;
  };
  return (_index: number): Float32Array => {
    const vector = Float32Array.from({ length: dims }, next);
    const norm = Math.hypot(...vector);
    return vector.map((value) => value / norm);
  };
}

type Work<T> = (db: Kysely<TenantSchema>, client: Client) => Promise<T>;

/** A tenant pool over the migrated file tenants under `root`, as the API's own pool opens them. */
export async function openFileTenants(root: string, dims: number) {
  const pool = createTenantPool(
    await createFileTenantDbProvider(root),
    createManualClock(0),
    {
      capacity: 4,
      renewBeforeMs: 0,
      busyTimeoutMs: 5000,
      requestTimeoutMs: 60_000,
    },
    { oldestSchema: 1, readerVersion: 1 },
    tenantMigrations(dims),
    createLogger({ service: "test", strict: true, sink: () => undefined }),
  );
  return {
    async read<T>(tenantId: string, work: r<Work<T>>) {
      const result = await pool.read(
        tenantId,
        AbortSignal.timeout(60_000),
        work,
      );
      if (result.kind !== "ready")
        throw new Error("Tenant schema must be supported");
      return result.value;
    },
    async write<T>(tenantId: string, work: r<Work<T>>) {
      const result = await pool.write(
        tenantId,
        AbortSignal.timeout(300_000),
        work,
      );
      if (result.kind !== "ready")
        throw new Error("Tenant schema must be supported");
      return result.value;
    },
    close: () => pool.close(),
  };
}
