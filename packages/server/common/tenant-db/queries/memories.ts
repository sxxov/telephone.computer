import type { Kysely } from "kysely";
import type { TenantSchema } from "../schema";
import { indexMemoryText } from "./memory-index";
import { insertRows, placeholders, type TenantStatement } from "./statements";

export type MemoryRow = {
  id: string;
  chatKey: string;
  content: string;
  subjectRef: string | null;
  speakerRef: string | null;
  sourceStartAt: string;
  sourceEndAt: string;
  extractionKey: string;
  modelRev: string;
  promptRev: string;
  createdAt: number;
};

/**
 * New memories, immutable from here on, their rows in the active projection
 * and their full-text index rows (C105), so no memory is written unindexed.
 */
export function insertMemories(
  memories: readonly r<MemoryRow>[],
): TenantStatement[] {
  return [
    ...insertRows(
      `INSERT INTO memories (id, chat_key, content, subject_ref, speaker_ref,
        source_start_at, source_end_at, extraction_key, model_rev, prompt_rev, created_at)`,
      memories.map((memory) => [
        memory.id,
        memory.chatKey,
        memory.content,
        memory.subjectRef,
        memory.speakerRef,
        memory.sourceStartAt,
        memory.sourceEndAt,
        memory.extractionKey,
        memory.modelRev,
        memory.promptRev,
        memory.createdAt,
      ]),
    ),
    ...insertRows(
      "INSERT INTO memory_active (memory_id)",
      memories.map((memory) => [memory.id]),
    ),
    ...indexMemoryText(
      memories.map((memory) => ({
        memoryId: memory.id,
        chatKey: memory.chatKey,
        content: memory.content,
      })),
    ),
  ];
}

export function insertCitations(
  citations: readonly r<{ memoryId: string; sourceRefId: string }>[],
): TenantStatement[] {
  return insertRows(
    "INSERT INTO memory_citations (memory_id, source_ref_id)",
    citations.map((citation) => [citation.memoryId, citation.sourceRefId]),
  );
}

/** Supersession links; a superseded memory leaves the active projection but stays in history. */
export function insertSupersessions(
  links: readonly r<{ oldMemoryId: string; newMemoryId: string }>[],
): TenantStatement[] {
  if (links.length === 0) return [];
  const old = [...new Set(links.map((link) => link.oldMemoryId))];
  return [
    ...insertRows(
      "INSERT INTO memory_supersessions (old_memory_id, new_memory_id)",
      links.map((link) => [link.oldMemoryId, link.newMemoryId]),
    ),
    {
      sql: `DELETE FROM memory_active WHERE memory_id IN (${placeholders(old.length)})`,
      args: old,
    },
  ];
}

/**
 * Invalidates every memory that cites one source revision, computed in SQL
 * from `memory_citations` (C33: only the memories citing it). One memory may
 * collect many invalidations; each leaves the active projection.
 */
export function invalidateCiting(
  sourceRefId: string,
  reason: "source_edited" | "source_deleted",
  invalidatedAt: number,
): TenantStatement[] {
  return [
    {
      sql: `INSERT INTO memory_invalidations (id, memory_id, source_ref_id, reason, invalidated_at)
        SELECT memory_id || ':' || source_ref_id || ':' || ?, memory_id, source_ref_id, ?, ?
        FROM memory_citations WHERE source_ref_id = ?
        ON CONFLICT DO NOTHING`,
      args: [reason, reason, invalidatedAt, sourceRefId],
    },
    {
      sql: `DELETE FROM memory_active WHERE memory_id IN
        (SELECT memory_id FROM memory_citations WHERE source_ref_id = ?)`,
      args: [sourceRefId],
    },
  ];
}

/**
 * The first memory (by id) that one extraction made citing a source message
 * of the chat: what a remember request ends with when its commit was replayed
 * (P3-18). Null when no memory of that extraction cites it.
 */
export async function memoryFromExtraction(
  db: Kysely<TenantSchema>,
  input: r<{ extractionKey: string; chatKey: string; sourceMessageId: string }>,
): Promise<string | null> {
  const row = await db
    .selectFrom("memories")
    .innerJoin("memory_citations", "memory_citations.memory_id", "memories.id")
    .innerJoin(
      "source_messages",
      "source_messages.id",
      "memory_citations.source_ref_id",
    )
    .select("memories.id")
    .where("memories.extraction_key", "=", input.extractionKey)
    .where("source_messages.chat_key", "=", input.chatKey)
    .where("source_messages.source_message_id", "=", input.sourceMessageId)
    .orderBy("memories.id")
    .limit(1)
    .executeTakeFirst();
  return row?.id ?? null;
}
