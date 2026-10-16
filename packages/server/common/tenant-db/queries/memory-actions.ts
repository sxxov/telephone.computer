import { sql, type Kysely } from "kysely";
import type { TenantSchema } from "../schema";
import { placeholders, type TenantStatement } from "./statements";

/** Whether the tenant holds a memory with this id, in any state. */
export async function memoryExists(
  db: Kysely<TenantSchema>,
  memoryId: string,
): Promise<boolean> {
  const row = await db
    .selectFrom("memories")
    .select("id")
    .where("id", "=", memoryId)
    .executeTakeFirst();
  return row !== undefined;
}

export type ChatMemoriesPage = {
  chatKey: string;
  /** The page starts after this memory id; the first page has none. */
  afterId: string;
  limit: number;
};

/**
 * Up to `limit` ids of the chat's active memories after `afterId`, in id
 * order: a walk of the active projection, so a clear reads each memory once
 * however many it has already invalidated.
 */
export async function readActiveChatMemoryIds(
  db: Kysely<TenantSchema>,
  page: r<ChatMemoriesPage>,
): Promise<string[]> {
  // CROSS JOIN fixes the order: the active rows after the cursor, by id, each checked for its chat. Left to
  // choose, the planner walks every memory of the chat (cleared ones too) and sorts them on each claim.
  const result = await sql<{ memory_id: string }>`
    SELECT active.memory_id FROM memory_active AS active
    CROSS JOIN memories AS memory ON memory.id = active.memory_id
    WHERE active.memory_id > ${page.afterId} AND memory.chat_key = ${page.chatKey}
    ORDER BY active.memory_id LIMIT ${page.limit}`.execute(db);
  return result.rows.map((row) => row.memory_id);
}

/**
 * The user's delete of memories as one tenant batch: a `user_deleted`
 * invalidation per cited source (the one-to-many invalidation rows, so the
 * memories stay immutable), the memories leave the active projection, and
 * one outbox row each tells `apply_outbox` to drop the suggestions that
 * cite them (target §5.5). Only memories this call newly invalidated get an
 * outbox row (`at` marks them), so a repeat changes nothing. Keep
 * `memoryIds` within `TENANT_STATEMENT_MAX_PARAMETERS`.
 */
export function invalidateByUser(
  prefix: string,
  memoryIds: readonly string[],
  at: number,
): TenantStatement[] {
  if (memoryIds.length === 0) return [];
  const ids = placeholders(memoryIds.length);
  return [
    {
      sql: `INSERT INTO memory_invalidations (id, memory_id, source_ref_id, reason, invalidated_at)
        SELECT memory_id || ':' || source_ref_id || ':user_deleted', memory_id, source_ref_id,
          'user_deleted', ?
        FROM memory_citations WHERE memory_id IN (${ids})
        ON CONFLICT DO NOTHING`,
      args: [at, ...memoryIds],
    },
    {
      sql: `DELETE FROM memory_active WHERE memory_id IN (${ids})`,
      args: memoryIds,
    },
    {
      sql: `INSERT INTO outbox (id, kind, memory_id, chat_key, created_at)
        SELECT ? || ':u:' || memory.id, 'memory_invalidated', memory.id, memory.chat_key, ?
        FROM memories AS memory
        WHERE memory.id IN (${ids}) AND EXISTS (
          SELECT 1 FROM memory_invalidations AS invalidation
          WHERE invalidation.memory_id = memory.id
            AND invalidation.reason = 'user_deleted' AND invalidation.invalidated_at = ?)`,
      args: [prefix, at, ...memoryIds, at],
    },
  ];
}
