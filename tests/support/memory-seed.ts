import type { Client } from "@libsql/client";
import {
  insertMemories,
  type MemoryRow,
} from "@server/common/tenant-db/queries/memories";
import { runTenantBatch } from "@server/common/tenant-db/queries/statements";

/** The id of the `index`-th synthetic memory of a set; ids sort in index order. */
export function memoryIdOf(prefix: string, index: number): string {
  return `${prefix}-${String(index).padStart(6, "0")}`;
}

/** Synthetic memory text that names its id, so a fake embedder can tell which memory it embedded. */
export function memoryContentOf(id: string): string {
  return `Synthetic memory ${id} about the weekly cafe meeting.`;
}

/** `count` synthetic memories of one chat, as a commit would have written them. */
export function syntheticMemories(
  prefix: string,
  count: number,
  chatKey = "c".repeat(64),
): MemoryRow[] {
  return Array.from({ length: count }, (_, index) => {
    const id = memoryIdOf(prefix, index);
    return {
      id,
      chatKey,
      content: memoryContentOf(id),
      subjectRef: null,
      speakerRef: null,
      sourceStartAt: "2026-10-01T00:00:00.000Z",
      sourceEndAt: "2026-10-01T00:01:00.000Z",
      extractionKey: "e".repeat(64),
      modelRev: "synthetic-model",
      promptRev: "synthetic-prompt",
      createdAt: 1000 + index,
    };
  });
}

/** Writes memories (and their active rows) without vectors, in batches of `pageSize`. */
export async function seedMemories(
  client: Client,
  memories: readonly r<MemoryRow>[],
  pageSize = 500,
): Promise<void> {
  for (let start = 0; start < memories.length; start += pageSize)
    await runTenantBatch(
      client,
      insertMemories(memories.slice(start, start + pageSize)),
    );
}
