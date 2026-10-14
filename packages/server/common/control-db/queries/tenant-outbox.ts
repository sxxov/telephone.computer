import { sql, type CompiledQuery } from "kysely";
import type { ControlDb } from "../client";
import { CONTROL_INSERT_MAX_ROWS } from "../limits";
import type { EnqueueInput } from "./jobs-types";

/**
 * Marks the tenant as having outbox rows to apply, before the commit's tenant
 * batch runs (target §5.4 step 1). `apply_outbox` clears the mark only at the
 * `pending_seq` it read, so a commit that lands meanwhile keeps it.
 */
export function markOutboxPending(
  control: ControlDb,
  tenantId: string,
  now: number,
): CompiledQuery {
  return control.db
    .insertInto("tenant_outbox_pending")
    .values({ tenant_id: tenantId, pending_seq: 1, since: now })
    .onConflict((conflict) =>
      conflict.column("tenant_id").doUpdateSet({
        pending_seq: sql<number>`tenant_outbox_pending.pending_seq + 1`,
      }),
    )
    .compile();
}

/**
 * Enqueues `apply_outbox` for a marked tenant, in the same batch as the
 * commit's control effects. At most one is queued per tenant (a partial
 * unique index), so a second enqueue does nothing.
 */
export function enqueueApplyOutbox(
  control: ControlDb,
  job: r<EnqueueInput["job"]>,
): CompiledQuery {
  return sql`INSERT INTO jobs (id, kind, tenant_id, chat_key, group_id, idempotency_key,
      priority, max_attempts, run_after, payload, created_at, updated_at)
    SELECT ${job.id}, ${job.kind}, ${job.tenant_id}, ${job.chat_key}, ${job.group_id},
      ${job.idempotency_key}, ${job.priority}, ${job.max_attempts}, ${job.run_after},
      ${job.payload}, ${job.created_at}, ${job.updated_at}
    WHERE EXISTS (SELECT 1 FROM tenant_outbox_pending WHERE tenant_id = ${job.tenant_id})
    ON CONFLICT DO NOTHING`.compile(control.db);
}

/** The tenant's mark, or null when nothing is pending. */
export async function readOutboxPending(
  control: ControlDb,
  tenantId: string,
): Promise<number | null> {
  const row = await control.db
    .selectFrom("tenant_outbox_pending")
    .select("pending_seq")
    .where("tenant_id", "=", tenantId)
    .executeTakeFirst();
  return row?.pending_seq ?? null;
}

/** Clears the mark only if no commit marked it again since `pendingSeq` was read. */
export function clearOutboxPending(
  control: ControlDb,
  tenantId: string,
  pendingSeq: number,
): CompiledQuery {
  return control.db
    .deleteFrom("tenant_outbox_pending")
    .where("tenant_id", "=", tenantId)
    .where("pending_seq", "=", pendingSeq)
    .compile();
}

/**
 * Applies superseded and invalidated memories to the caches (target §5.5):
 * deletes the suggestion rows that depend on them and writes markers, so a
 * job that searched before the change cannot cache options citing them.
 */
export function invalidateCachedMemories(
  control: ControlDb,
  ownerTenantId: string,
  memoryIds: readonly string[],
  now: number,
): CompiledQuery[] {
  const statements: CompiledQuery[] = [];
  for (
    let start = 0;
    start < memoryIds.length;
    start += CONTROL_INSERT_MAX_ROWS
  ) {
    const page = memoryIds.slice(start, start + CONTROL_INSERT_MAX_ROWS);
    statements.push(
      control.db
        .insertInto("invalidated_memories")
        .values(
          page.map((memoryId) => ({
            owner_tenant_id: ownerTenantId,
            memory_id: memoryId,
            invalidated_at: now,
          })),
        )
        .onConflict((conflict) => conflict.doNothing())
        .compile(),
      control.db
        .deleteFrom("suggestion_cache")
        .where("id", "in", (eb) =>
          eb
            .selectFrom("suggestion_dependencies")
            .select("suggestion_id")
            .where("owner_tenant_id", "=", ownerTenantId)
            .where("memory_id", "in", page),
        )
        .compile(),
    );
  }
  return statements;
}

/**
 * Tenants marked since before `before` with no `apply_outbox` queued or
 * running: a commit's control batch that would have enqueued it was lost
 * (`kill -9` between the tenant and the control batch), so the reaper
 * enqueues it (target §5.4). Oldest marks first, at most `limit`.
 */
export async function strandedOutboxTenants(
  control: ControlDb,
  before: number,
  limit: number,
): Promise<string[]> {
  const rows = await sql<{
    tenant_id: string;
  }>`SELECT tenant_id FROM tenant_outbox_pending AS pending
    WHERE since < ${before} AND NOT EXISTS (SELECT 1 FROM jobs
      WHERE jobs.kind = 'apply_outbox' AND jobs.tenant_id = pending.tenant_id
        AND jobs.state IN ('queued', 'leased'))
    ORDER BY since, tenant_id LIMIT ${limit}`.execute(control.db);
  return rows.rows.map((row) => row.tenant_id);
}
