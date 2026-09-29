import type { CanonicalChatRef } from "@telephone/contracts/source";
import { sql, type Kysely } from "kysely";

import type { TenantSchema } from "../../storage/src/tenant.js";

export interface MemoryCursor {
  effectiveAt: string;
  memoryId: string;
}

export interface ActiveMemory {
  id: string;
  content: string;
  recordedAt: string;
  effectiveAt: string;
  extractionVersion: string;
  sourceRefIds: string[];
}

export interface ActiveMemoryPage {
  memories: ActiveMemory[];
  next: MemoryCursor | null;
}

interface MemoryRow {
  id: string;
  content: string;
  recorded_at: string;
  effective_at: string;
  extraction_version: string;
}

export async function readOwnerActiveMemories(
  db: r<Kysely<TenantSchema>>,
  chat: r<CanonicalChatRef>,
  limit: number,
  cursor: r<MemoryCursor> | null = null,
): Promise<ActiveMemoryPage> {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("Memory page limit must be between 1 and 100");
  }
  const rows = await sql<MemoryRow>`
    SELECT memory.id, memory.content, memory.recorded_at,
      memory.effective_at, memory.extraction_version
    FROM memory_events AS memory
    JOIN memory_active AS active ON active.memory_id = memory.id
    WHERE memory.network = ${chat.network}
      AND memory.account_id = ${chat.accountId}
      AND memory.realm_id IS ${chat.realmId ?? null}
      AND memory.conversation_id = ${chat.conversationId}
      AND (
        ${cursor === null} OR memory.effective_at < ${cursor?.effectiveAt ?? ""}
        OR (memory.effective_at = ${cursor?.effectiveAt ?? ""}
          AND memory.id < ${cursor?.memoryId ?? ""})
      )
      AND NOT EXISTS (
        SELECT 1 FROM memory_citations AS citation
        JOIN source_refs AS source ON source.id = citation.source_ref_id
        LEFT JOIN source_heads AS head ON head.message_key = source.message_key
        LEFT JOIN source_parent_heads AS parent ON parent.parent_key = source.parent_key
        WHERE citation.memory_id = memory.id
          AND (parent.status IS NOT 'active'
            OR source.status IS NOT 'present'
            OR head.current_source_ref_id IS NOT citation.source_ref_id)
      )
    ORDER BY memory.effective_at DESC, memory.id DESC
    LIMIT ${limit + 1}
  `.execute(db);
  const selected = rows.rows.slice(0, limit);
  const last = selected.at(-1);
  const ids = selected.map((row: r<MemoryRow>) => row.id);
  const citations =
    ids.length === 0
      ? []
      : await db
          .selectFrom("memory_citations")
          .select(["memory_id", "source_ref_id"])
          .where("memory_id", "in", ids)
          .orderBy("source_ref_id")
          .execute();
  const sourceRefs = new Map<string, string[]>();
  for (const citation of citations) {
    const list = sourceRefs.get(citation.memory_id) ?? [];
    list.push(citation.source_ref_id);
    sourceRefs.set(citation.memory_id, list);
  }
  return {
    memories: selected.map((row: r<MemoryRow>) => ({
      id: row.id,
      content: row.content,
      recordedAt: row.recorded_at,
      effectiveAt: row.effective_at,
      extractionVersion: row.extraction_version,
      sourceRefIds: sourceRefs.get(row.id) ?? [],
    })),
    next:
      rows.rows.length > limit && last !== undefined
        ? {
            effectiveAt: last.effective_at,
            memoryId: last.id,
          }
        : null,
  };
}
