import type { Client } from "@libsql/client";
import {
  insertCitations,
  insertMemories,
  insertSupersessions,
  invalidateCiting,
  type MemoryRow,
} from "@server/common/tenant-db/queries/memories";
import {
  insertSourceMessages,
  sourceRefId,
} from "@server/common/tenant-db/queries/sources";
import {
  runTenantBatch,
  type TenantStatement,
} from "@server/common/tenant-db/queries/statements";
import { memoryContentOf, memoryIdOf } from "./memory-seed";

/** The first synthetic memory's evidence time; each later one is a minute after the one before. */
const FIRST_AT = Date.parse("2026-10-01T00:00:00.000Z");
const MINUTE = 60_000;

/** The one source message a history memory cites. */
export function historyCitation(row: r<MemoryRow>) {
  return {
    sourceMessageId: `message-${row.id}`,
    revision: "original",
    sentAt: new Date(Date.parse(row.sourceStartAt) + 30_000).toISOString(),
  };
}

/**
 * `count` memories of one chat, as commits write them: memory `i` was stated
 * `i` minutes after the first and committed at `1000 + i`, so a newest-first
 * list is the reverse of index order. `at` overrides a memory's evidence
 * time (as minutes after the first), to make ties.
 */
export function chatHistory(
  prefix: string,
  chatKey: string,
  count: number,
  at: (index: number) => number = (index) => index,
): MemoryRow[] {
  return Array.from({ length: count }, (_, index) => {
    const id = memoryIdOf(prefix, index);
    const start = FIRST_AT + at(index) * MINUTE;
    return {
      id,
      chatKey,
      content: memoryContentOf(id),
      subjectRef: null,
      speakerRef: `speaker-${id}`,
      sourceStartAt: new Date(start).toISOString(),
      sourceEndAt: new Date(start + MINUTE).toISOString(),
      extractionKey: "e".repeat(64),
      modelRev: "synthetic-model",
      promptRev: "synthetic-prompt",
      createdAt: 1000 + index,
    };
  });
}

type History = {
  memories: readonly r<MemoryRow>[];
  /** Replacements: each old memory leaves the active projection. */
  supersessions?: readonly r<{ oldMemoryId: string; newMemoryId: string }>[];
  /** Source changes: every memory citing that memory's message is invalidated. */
  invalidations?: readonly r<{
    memoryId: string;
    reason: "source_deleted" | "source_edited";
  }>[];
};

function memoryStatements(rows: readonly r<MemoryRow>[]): TenantStatement[] {
  return [
    ...rows.flatMap((row) =>
      insertSourceMessages(row.chatKey, [
        {
          ...historyCitation(row),
          senderRef: row.speakerRef ?? "b".repeat(64),
          contentDigest: "d".repeat(64),
        },
      ]),
    ),
    ...insertMemories(rows),
    ...insertCitations(
      rows.map((row) => {
        const citation = historyCitation(row);
        return {
          memoryId: row.id,
          sourceRefId: sourceRefId(
            row.chatKey,
            citation.sourceMessageId,
            citation.revision,
          ),
        };
      }),
    ),
  ];
}

function historyStatements(history: r<History>): TenantStatement[] {
  const byId = new Map(history.memories.map((row) => [row.id, row]));
  return [
    ...insertSupersessions(history.supersessions ?? []),
    ...(history.invalidations ?? []).flatMap((invalidation) => {
      const row = byId.get(invalidation.memoryId)!;
      const citation = historyCitation(row);
      return invalidateCiting(
        sourceRefId(row.chatKey, citation.sourceMessageId, citation.revision),
        invalidation.reason,
        5000,
      );
    }),
  ];
}

/** Writes a chat history, a page of memories per batch, then its supersessions and invalidations. */
export async function seedHistory(client: Client, history: r<History>) {
  for (let start = 0; start < history.memories.length; start += 250)
    await runTenantBatch(
      client,
      memoryStatements(history.memories.slice(start, start + 250)),
    );
  const links = historyStatements(history);
  if (links.length > 0) await runTenantBatch(client, links);
}
