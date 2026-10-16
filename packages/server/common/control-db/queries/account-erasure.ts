import { sql, type RawBuilder } from "kysely";
import type { ControlDb } from "../client";

// The erasure sweep's reads and bounded writes for users who deleted their account (P3-15). Each is
// idempotent, keyed by the user id and the rows still there, so a crash at any point resumes by running
// the same steps again.

/** The oldest deleted user the sweep has not finished, if any. */
export async function nextErasure(control: ControlDb): Promise<string | null> {
  const row = await control.db
    .selectFrom("user")
    .select("id")
    .where("deleted_at", "is not", null)
    .where("erased_at", "is", null)
    .orderBy("deleted_at")
    .orderBy("id")
    .limit(1)
    .executeTakeFirst();
  return row?.id ?? null;
}

/**
 * Cancels the tenant's jobs that are waiting (the reaper requeues a lost
 * lease, so this runs every sweep) and says whether a worker still holds one.
 * The tenant's database is erased only once none does, so no commit meets it
 * half gone.
 */
export async function settleJobs(
  control: ControlDb,
  userId: string,
  now: number,
  signal: AbortSignal,
): Promise<{ leased: boolean }> {
  const results = await control.withWriteRetry(
    () =>
      control.batch([
        sql`UPDATE jobs SET state = 'cancelled', updated_at = ${now}
          WHERE tenant_id = ${userId} AND state IN ('queued', 'failed_retryable')`,
        sql`SELECT EXISTS (SELECT 1 FROM jobs
          WHERE tenant_id = ${userId} AND state = 'leased') AS leased`,
      ]),
    signal,
  );
  return { leased: Boolean(results[1]!.rows[0]?.leased) };
}

type Removal = {
  userId: string;
  /** Rows one table loses per call. */
  limit: number;
  /** Whether a notification relay revokes devices' push registrations: their rows wait for it. */
  relay: boolean;
};

/**
 * Removes, in one batch of at most `limit` rows per table, the control rows
 * that name the deleted user, and returns how many it removed: cache rows
 * that cite their memories (their dependencies go with them), invalidation
 * markers, chats and source accounts, history runs (and their windows),
 * processing progress, upload locks, feed entries, remember requests, mail and jobs that no
 * worker holds, unused pilot grants, the outbox mark, and the devices whose
 * registrations the relay confirmed revoked. Usage rows keep their cost but
 * lose the user's id. The tenant row goes last, so the caller erases the
 * tenant's database before the first call.
 */
export async function removeUserRows(
  control: ControlDb,
  removal: r<Removal>,
  signal: AbortSignal,
): Promise<number> {
  const { userId, limit } = removal;
  const some = (table: string, where: RawBuilder<boolean>) =>
    sql`DELETE FROM ${sql.table(table)} WHERE rowid IN (
      SELECT rowid FROM ${sql.table(table)} WHERE ${where} LIMIT ${limit})`;
  const ready = removal.relay
    ? sql<boolean>`push_revoked_at IS NOT NULL`
    : sql<boolean>`1`;
  const results = await control.withWriteRetry(
    () =>
      control.batch([
        sql`DELETE FROM suggestion_cache WHERE id IN (
          SELECT suggestion_id FROM suggestion_dependencies
          WHERE owner_tenant_id = ${userId} LIMIT ${limit})`,
        some("invalidated_memories", sql`owner_tenant_id = ${userId}`),
        some("chats", sql`owner_tenant_id = ${userId}`),
        some("source_accounts", sql`user_id = ${userId}`),
        some("history_runs", sql`tenant_id = ${userId}`),
        some("chat_progress", sql`tenant_id = ${userId}`),
        some("upload_locks", sql`tenant_id = ${userId}`),
        some("change_entries", sql`user_id = ${userId}`),
        some("remember_requests", sql`user_id = ${userId}`),
        sql`DELETE FROM change_feeds WHERE user_id = ${userId}
          AND NOT EXISTS (SELECT 1 FROM change_entries WHERE user_id = ${userId})`,
        some(
          "pilot_grants",
          sql`tenant_id = ${userId} AND consumed_group_id IS NULL`,
        ),
        sql`DELETE FROM tenant_outbox_pending WHERE tenant_id = ${userId}`,
        sql`UPDATE usage_ledger SET tenant_id = NULL WHERE rowid IN (
          SELECT rowid FROM usage_ledger WHERE tenant_id = ${userId} LIMIT ${limit})`,
        some(
          "jobs",
          sql`tenant_id = ${userId} AND state <> 'leased' AND NOT EXISTS (
            SELECT 1 FROM worker_machines WHERE worker_machines.job_id = jobs.id)`,
        ),
        some(
          "devices",
          sql`user_id = ${userId} AND revoked_at IS NOT NULL AND ${ready}`,
        ),
        // A canary record of the fleet migration points at the tenant row.
        sql`DELETE FROM tenant_fleet_canaries WHERE tenant_id = ${userId}`,
        sql`DELETE FROM tenants WHERE user_id = ${userId}`,
      ]),
    signal,
  );
  return results.reduce((sum, result) => sum + result.rowsAffected, 0);
}

/**
 * Records that the user's erasure is complete, once no device row or tenant
 * row is left; false while any is.
 */
export async function markErased(
  control: ControlDb,
  userId: string,
  now: number,
  signal: AbortSignal,
): Promise<boolean> {
  const result = await control.withWriteRetry(
    () =>
      control.run(
        sql`UPDATE "user" SET erased_at = ${now}
          WHERE id = ${userId} AND deleted_at IS NOT NULL AND erased_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM devices WHERE user_id = ${userId})
            AND NOT EXISTS (SELECT 1 FROM tenants WHERE user_id = ${userId})`,
      ),
    signal,
  );
  return result.rowsAffected > 0;
}
