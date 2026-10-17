import type { RawBuilder } from "kysely";
import { sql } from "kysely";
import type { ControlDb } from "../client";
import type { DueSubscription } from "./store-subscriptions";

/**
 * The statement that asks for a deleted payer's Google Play subscriptions to be closed at the store (P3-22),
 * for the account deletion's batch: every one but a refunded or revoked one is marked, and is claimable at
 * once. A lapsed one is marked too: Play's account hold and pause can resume and charge a person who has no
 * account, and cancelling a subscription that is truly over only answers that Play has nothing to cancel.
 * `live` is the batch's check that the account is not yet deleted, so a repeated deletion marks nothing.
 * The App Store has no such call: people end an Apple subscription in Settings, which the deletion says.
 */
export function closeRequestStatement(
  userId: string,
  now: number,
  live: r<RawBuilder<boolean>>,
): RawBuilder<unknown> {
  return sql`UPDATE store_subscriptions SET close_requested_at = ${now}, checked_at = 0
    WHERE tenant_id = ${userId} AND store = 'google_play' AND state NOT IN ('refunded', 'revoked')
      AND close_requested_at IS NULL AND ${live}`;
}

/**
 * Claims up to `limit` subscriptions waiting to be closed that no sweep claimed since `askedBefore`, oldest
 * request first, so two replicas do not call the store about the same ones.
 */
export async function claimClosing(
  control: ControlDb,
  now: number,
  limit: number,
  askedBefore: number,
  signal: AbortSignal,
): Promise<DueSubscription[]> {
  // A read first: a sweep with nothing to close takes no write lock.
  const waiting = await sql`SELECT 1 FROM store_subscriptions
    WHERE close_requested_at IS NOT NULL AND checked_at <= ${askedBefore} LIMIT 1`.execute(
    control.db,
  );
  if (waiting.rows.length === 0) return [];
  const result = await control.withWriteRetry(
    () =>
      control.run(
        sql`UPDATE store_subscriptions SET checked_at = ${now} WHERE id IN (
          SELECT id FROM store_subscriptions
          WHERE close_requested_at IS NOT NULL AND checked_at <= ${askedBefore}
          ORDER BY close_requested_at, id LIMIT ${limit})
        RETURNING id, store, store_ref, tenant_id, product_id, state, access_until, event_at`,
      ),
    signal,
  );
  return result.rows.map((row) => ({
    id: row.id as string,
    store: row.store as DueSubscription["store"],
    storeRef: row.store_ref as string,
    tenantId: row.tenant_id as string,
    productId: row.product_id as string,
    state: row.state as DueSubscription["state"],
    accessUntil: row.access_until as number,
    eventAt: row.event_at as number,
  }));
}

/**
 * Records that the store was told to stop charging for a subscription: the request is cleared and the row no
 * longer reads as paying. Repeating it, or two replicas doing it together, changes nothing more.
 */
export async function markClosed(
  control: ControlDb,
  now: number,
  id: string,
  signal: AbortSignal,
): Promise<boolean> {
  const result = await control.withWriteRetry(
    () =>
      control.run(
        sql`UPDATE store_subscriptions SET close_requested_at = NULL, state = 'lapsed', updated_at = ${now}
          WHERE id = ${id} AND close_requested_at IS NOT NULL`,
      ),
    signal,
  );
  return result.rowsAffected > 0;
}
