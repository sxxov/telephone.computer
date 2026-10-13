import type { Kysely } from "kysely";
import type { TenantSchema } from "../schema";
import { placeholders, type TenantStatement } from "./statements";

/**
 * Outbox rows for superseded memories, written in the commit batch; `apply_outbox`
 * applies them to the control DB's caches (target §5.5). Ids start with the
 * commit's own prefix, so two commits never collide.
 */
export function outboxSuperseded(
  prefix: string,
  memoryIds: readonly string[],
  createdAt: number,
): TenantStatement[] {
  const ids = [...new Set(memoryIds)];
  if (ids.length === 0) return [];
  return [
    {
      sql: `INSERT INTO outbox (id, kind, memory_id, chat_key, created_at)
        SELECT ? || ':s:' || id, 'memory_superseded', id, chat_key, ?
        FROM memories WHERE id IN (${placeholders(ids.length)})`,
      args: [prefix, createdAt, ...ids],
    },
  ];
}

/** Outbox rows for the invalidations this batch wrote for one source revision. */
export function outboxInvalidated(
  prefix: string,
  invalidation: r<{
    sourceRefId: string;
    reason: "source_edited" | "source_deleted";
  }>,
  invalidatedAt: number,
): TenantStatement {
  return {
    sql: `INSERT INTO outbox (id, kind, memory_id, chat_key, created_at)
      SELECT ? || ':i:' || invalidation.id, 'memory_invalidated',
        invalidation.memory_id, memory.chat_key, ?
      FROM memory_invalidations AS invalidation
      JOIN memories AS memory ON memory.id = invalidation.memory_id
      WHERE invalidation.source_ref_id = ? AND invalidation.reason = ?
        AND invalidation.invalidated_at = ?`,
    args: [
      prefix,
      invalidatedAt,
      invalidation.sourceRefId,
      invalidation.reason,
      invalidatedAt,
    ],
  };
}

/** The oldest page of outbox rows. */
export function readOutbox(db: Kysely<TenantSchema>, limit: number) {
  return db
    .selectFrom("outbox")
    .select(["id", "kind", "memory_id", "chat_key"])
    .orderBy("created_at")
    .orderBy("id")
    .limit(limit)
    .execute();
}

/** Removes outbox rows once their effects are in the control DB. */
export function deleteOutbox(ids: readonly string[]): TenantStatement {
  return {
    sql: `DELETE FROM outbox WHERE id IN (${placeholders(ids.length)})`,
    args: ids,
  };
}
