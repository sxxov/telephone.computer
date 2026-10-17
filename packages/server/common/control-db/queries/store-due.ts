import type {
  StoreName,
  SubscriptionState,
} from "@common/contracts/http/billing";
import type { StorePlanId } from "@common/contracts/plans";
import { sql } from "kysely";

/** A subscription a sweep has claimed to ask the store about, or to close at the store. */
export type DueSubscription = {
  id: string;
  store: StoreName;
  storeRef: string;
  tenantId: string;
  productId: string;
  plan: StorePlanId;
  slot: number;
  state: SubscriptionState;
  accessUntil: number;
  periodStart: number;
  periodEnd: number;
  eventAt: number;
};

/** The columns a claiming `UPDATE ... RETURNING` names, which `dueOf` reads. */
export const DUE_COLUMNS = sql`id, store, store_ref, tenant_id, product_id, plan, slot, state, access_until,
  period_start, period_end, event_at`;

export function dueOf(row: r<Record<string, unknown>>): DueSubscription {
  return {
    id: row.id as string,
    store: row.store as StoreName,
    storeRef: row.store_ref as string,
    tenantId: row.tenant_id as string,
    productId: row.product_id as string,
    plan: row.plan as StorePlanId,
    slot: row.slot as number,
    state: row.state as SubscriptionState,
    accessUntil: row.access_until as number,
    periodStart: row.period_start as number,
    periodEnd: row.period_end as number,
    eventAt: row.event_at as number,
  };
}
