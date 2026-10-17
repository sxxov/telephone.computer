import type {
  StoreName,
  SubscriptionState,
  SubscriptionsPage,
} from "@common/contracts/http/billing";
import { STORE_PLANS, type StorePlanId } from "@common/contracts/plans";
import type { Clock } from "@server/common/platform/clock";
import { uuidv7 } from "@server/common/platform/ids";
import { sql } from "kysely";
import type { ControlDb } from "../client";
import { claimClosing, markClosed } from "./store-closing";
import { DUE_COLUMNS, dueOf, type DueSubscription } from "./store-due";
import {
  expireStatements,
  fundedByUsable,
  liveGroupOf,
  pauseStatements,
  recoverStatements,
  usable,
} from "./store-funding";
import { termsStatements } from "./store-terms";

/**
 * What a store's verified proof or notification says about one subscription (P3-19). `eventAt` is the time
 * the store signed it, which orders events: an older one never undoes a newer one. `accessUntil` is the end
 * of the paid period, or of the grace period when `state` is `grace`; for an ended subscription it is when
 * access ended. `plan` and `slot` are what the product gives (the API's product map, C134), and the period is
 * the store billing period the event is in; the catalogue gives the seats and messages that go with the plan.
 */
export type StoreSnapshot = {
  store: StoreName;
  /** Apple's original transaction id, or the Play purchase token. */
  storeRef: string;
  /** The payer: the store's account id inside the proof, which names the user. */
  tenantId: string;
  productId: string;
  plan: StorePlanId;
  slot: number;
  state: SubscriptionState;
  accessUntil: number;
  periodStart: number;
  periodEnd: number;
  eventAt: number;
  /** The purchase this one replaces (a Play linked purchase token): its Space carries over. */
  replaces: string | null;
  /**
   * The plan the store says renews next, when it is not `plan`: a downgrade it scheduled for the renewal (BP-07).
   * Null when the plan renews as it is, or the store does not say.
   */
  pendingPlan: StorePlanId | null;
};

type ApplyOptions = {
  /** The notification's id, recorded so a redelivery is recognised; null for a purchase the app sent. */
  eventId: string | null;
  /** A Space the owner buys this subscription for, or null. */
  groupId: string | null;
};

/** One subscription as the owner sees it. */
export type SubscriptionRecord = {
  id: string;
  store: StoreName;
  storeRef: string;
  tenantId: string;
  productId: string;
  plan: StorePlanId;
  slot: number;
  state: SubscriptionState;
  accessUntil: number;
  /** The plan that takes over at the renewal, or null when this one renews. */
  pendingPlan: StorePlanId | null;
  /** The live Space it funds, or null. */
  groupId: string | null;
  /** It can fund a Space the owner has not created yet. */
  spaceAvailable: boolean;
};

export type ApplyResult = {
  /** The notification id was already recorded. Applying again is harmless, so this is only reported. */
  duplicate: boolean;
  /** The subscription after the event; null when its payer's account is deleted. */
  subscription: SubscriptionRecord | null;
};

export type StoreBillingPolicy = {
  /** How long a paused Space can be restored (C38, C49), counted from the end of its paid access. */
  recoveryMs: number;
  requiredSchemaVersion: number;
};

type ViewRow = {
  id: string;
  store: StoreName;
  store_ref: string;
  tenant_id: string;
  product_id: string;
  plan: StorePlanId;
  slot: number;
  state: SubscriptionState;
  access_until: number;
  pending_plan: StorePlanId | null;
  group_id: string | null;
  space_available: number;
};

function recordOf(row: r<ViewRow>): SubscriptionRecord {
  return {
    id: row.id,
    store: row.store,
    storeRef: row.store_ref,
    tenantId: row.tenant_id,
    productId: row.product_id,
    plan: row.plan,
    slot: row.slot,
    state: row.state,
    accessUntil: row.access_until,
    pendingPlan: row.pending_plan,
    groupId: row.group_id,
    spaceAvailable: row.space_available === 1,
  };
}

/** The columns of a subscription as the owner sees it, for rows aliased `sub`. */
function viewColumns(now: number) {
  return sql`sub.id, sub.store, sub.store_ref, sub.tenant_id, sub.product_id, sub.plan, sub.slot, sub.state, sub.access_until, sub.pending_plan,
    (${liveGroupOf("sub")}) AS group_id,
    (${usable(now)} AND EXISTS (SELECT 1 FROM pilot_grants AS spare
      WHERE spare.id = sub.grant_id AND spare.consumed_group_id IS NULL)) AS space_available`;
}

/** A store's subscription never reads as paid when its period is already over, whatever the store last said. */
function effectiveState(snapshot: r<StoreSnapshot>, now: number) {
  const paid = snapshot.state === "active" || snapshot.state === "grace";
  return paid && snapshot.accessUntil <= now ? "lapsed" : snapshot.state;
}

/** The Spaces this subscription funds, as one column of ids. */
function fundedGroups(store: string, ref: string) {
  return sql`SELECT sub.group_id AS id FROM store_subscriptions AS sub
      WHERE sub.store = ${store} AND sub.store_ref = ${ref} AND sub.group_id IS NOT NULL
    UNION
    SELECT spent.consumed_group_id FROM store_subscriptions AS sub
      JOIN pilot_grants AS spent ON spent.id = sub.grant_id
      WHERE sub.store = ${store} AND sub.store_ref = ${ref} AND spent.consumed_group_id IS NOT NULL`;
}

/**
 * The batch that records one store event: the notification id, the subscription (an older event than the
 * stored one changes nothing), the Space the owner bought it for, the grant a subscription mints for a Space
 * to be created (and the one it loses when it stops paying), then pausing and restoring the Spaces it funds.
 * Every statement is conditional on the rows it reads, so applying an event twice, or two replicas applying it
 * together, ends in the same rows.
 */
function applyStatements(
  snapshot: r<StoreSnapshot>,
  options: r<ApplyOptions>,
  now: number,
  policy: r<StoreBillingPolicy>,
) {
  const { store, storeRef: ref, tenantId: tenant } = snapshot;
  const state = effectiveState(snapshot, now);
  const spec = STORE_PLANS[snapshot.plan];
  const grantId = uuidv7();
  const mine = sql`sub.store = ${store} AND sub.store_ref = ${ref}`;
  const inherited =
    snapshot.replaces === null
      ? sql`NULL`
      : sql`(SELECT live.id FROM store_subscriptions AS old, groups AS live
          WHERE old.store = ${store} AND old.store_ref = ${snapshot.replaces}
            AND live.deleted_at IS NULL
            AND (live.id = old.group_id OR live.id = (SELECT used.consumed_group_id
              FROM pilot_grants AS used WHERE used.id = old.grant_id))
          LIMIT 1)`;
  const affected = fundedGroups(store, ref);
  const group = options.groupId;
  const eventId = options.eventId;
  return [
    // A first statement only when there is a notification id; `apply` reads its `rowsAffected` then.
    ...(eventId === null
      ? []
      : [
          sql`INSERT INTO store_events (store, event_id, received_at)
            VALUES (${store}, ${eventId}, ${now}) ON CONFLICT (store, event_id) DO NOTHING`,
        ]),
    sql`INSERT INTO store_subscriptions (id, store, store_ref, tenant_id, product_id, plan, slot, seats,
        monthly_messages, period_start, period_end, pending_plan, state, access_until, event_at, group_id,
        grant_id, checked_at, created_at, updated_at)
      SELECT ${uuidv7()}, ${store}, ${ref}, ${tenant}, ${snapshot.productId}, ${snapshot.plan}, ${snapshot.slot},
        ${spec.seats}, ${spec.monthlyMessages}, ${snapshot.periodStart}, ${snapshot.periodEnd},
        ${snapshot.pendingPlan}, ${state}, ${snapshot.accessUntil}, ${snapshot.eventAt}, ${inherited}, NULL, ${now}, ${now}, ${now}
      WHERE EXISTS (SELECT 1 FROM "user" WHERE id = ${tenant} AND deleted_at IS NULL)
      ON CONFLICT (store, store_ref) DO UPDATE SET product_id = excluded.product_id, plan = excluded.plan,
        slot = excluded.slot, seats = excluded.seats, monthly_messages = excluded.monthly_messages,
        period_start = excluded.period_start, period_end = excluded.period_end,
        pending_plan = excluded.pending_plan, state = excluded.state, access_until = excluded.access_until,
        event_at = excluded.event_at, updated_at = excluded.updated_at
      WHERE excluded.event_at >= store_subscriptions.event_at`,
    // The owner buys this for a Space they own that no other subscription funds, such as a paused one.
    ...(group === null
      ? []
      : [
          sql`UPDATE store_subscriptions SET group_id = ${group}
            WHERE store = ${store} AND store_ref = ${ref} AND tenant_id = ${tenant}
              AND NOT EXISTS (${liveGroupOf("store_subscriptions")})
              AND EXISTS (SELECT 1 FROM groups AS target
                JOIN group_members AS owner ON owner.group_id = target.id
                WHERE target.id = ${group} AND target.deleted_at IS NULL
                  AND owner.tenant_id = ${tenant} AND owner.role = 'owner'
                  AND EXISTS (SELECT 1 FROM store_subscriptions AS sub
                    WHERE sub.group_id = target.id OR sub.grant_id IN (
                      SELECT funding.id FROM pilot_grants AS funding WHERE funding.consumed_group_id = target.id))
                  AND NOT ${fundedByUsable(sql`target.id`, now, { store, storeRef: ref })})`,
        ]),
    // A grant no one can use now: the subscription stopped paying, or a Space is funded another way.
    sql`DELETE FROM pilot_grants WHERE consumed_group_id IS NULL AND id IN (
      SELECT sub.grant_id FROM store_subscriptions AS sub
      WHERE ${mine} AND sub.grant_id IS NOT NULL
        AND (NOT ${usable(now)} OR EXISTS (${liveGroupOf("sub")})))`,
    // A paying subscription with no live Space and no grant waiting mints one: creating a Space consumes it.
    sql`INSERT INTO pilot_grants (id, tenant_id, issued_at, consumed_group_id, plan, seats, monthly_messages,
        period_start, period_end, source)
      SELECT ${grantId}, sub.tenant_id, ${now}, NULL, sub.plan, sub.seats, sub.monthly_messages,
        sub.period_start, sub.period_end, 'store' FROM store_subscriptions AS sub
      WHERE ${mine} AND ${usable(now)}
        AND NOT EXISTS (${liveGroupOf("sub")})
        AND NOT EXISTS (SELECT 1 FROM pilot_grants AS waiting
          WHERE waiting.id = sub.grant_id AND waiting.consumed_group_id IS NULL)`,
    sql`UPDATE store_subscriptions SET grant_id = ${grantId}
      WHERE store = ${store} AND store_ref = ${ref}
        AND EXISTS (SELECT 1 FROM pilot_grants WHERE id = ${grantId})`,
    ...termsStatements(affected, mine, now),
    ...pauseStatements(affected, now, policy.recoveryMs),
    ...recoverStatements(affected, now, policy.requiredSchemaVersion),
    sql`SELECT ${viewColumns(now)} FROM store_subscriptions AS sub WHERE ${mine}`,
  ];
}

async function applyEvent(
  control: ControlDb,
  now: number,
  policy: r<StoreBillingPolicy>,
  snapshot: r<StoreSnapshot>,
  options: r<ApplyOptions>,
  signal: AbortSignal,
): Promise<ApplyResult> {
  const results = await control.withWriteRetry(
    () => control.batch(applyStatements(snapshot, options, now, policy)),
    signal,
  );
  // The batch's last statement selects the subscription's columns as `ViewRow`.
  const row = results.at(-1)!.rows[0] as ViewRow | undefined;
  return {
    duplicate: options.eventId !== null && results[0]!.rowsAffected === 0,
    subscription: row === undefined ? null : recordOf(row),
  };
}

async function listFor(
  control: ControlDb,
  now: number,
  tenantId: string,
  page: r<SubscriptionsPage>,
): Promise<{ items: SubscriptionRecord[]; next: string | null }> {
  const after =
    page.after === undefined ? sql`` : sql`AND sub.id < ${page.after}`;
  const result = await sql<ViewRow>`SELECT ${viewColumns(now)}
    FROM store_subscriptions AS sub
    WHERE sub.tenant_id = ${tenantId} ${after}
    ORDER BY sub.id DESC LIMIT ${page.limit + 1}`.execute(control.db);
  const items = result.rows.slice(0, page.limit).map(recordOf);
  return {
    items,
    next: result.rows.length > page.limit ? items.at(-1)!.id : null,
  };
}

/**
 * A subscription the sweep should ask the store about: it still reads as paying though its period ended, and no
 * sweep asked since `askedBefore`. A deleted account's subscription is left alone: no event is recorded for it
 * (the account has no Space to fund), so asking would never settle it.
 */
function due(now: number, askedBefore: number) {
  return sql<boolean>`state IN ('active', 'grace') AND access_until <= ${now} AND checked_at <= ${askedBefore}
    AND NOT EXISTS (SELECT 1 FROM "user" WHERE "user".id = store_subscriptions.tenant_id
      AND "user".deleted_at IS NOT NULL)`;
}

async function claimDue(
  control: ControlDb,
  now: number,
  limit: number,
  askedBefore: number,
  signal: AbortSignal,
): Promise<DueSubscription[]> {
  // A read first: a sweep with nothing due takes no write lock.
  const waiting = await sql`SELECT 1 FROM store_subscriptions
    WHERE ${due(now, askedBefore)} LIMIT 1`.execute(control.db);
  if (waiting.rows.length === 0) return [];
  const result = await control.withWriteRetry(
    () =>
      control.run(
        sql`UPDATE store_subscriptions SET checked_at = ${now} WHERE id IN (
          SELECT id FROM store_subscriptions
          WHERE ${due(now, askedBefore)}
          ORDER BY access_until, id LIMIT ${limit})
        RETURNING ${DUE_COLUMNS}`,
      ),
    signal,
  );
  return result.rows.map(dueOf);
}

async function expireDue(
  control: ControlDb,
  now: number,
  limit: number,
  signal: AbortSignal,
): Promise<number> {
  // A read first: a sweep with nothing to expire takes no write lock.
  const waiting = await sql`SELECT 1 FROM groups
    WHERE status = 'paused' AND recovery_until <= ${now} AND deleted_at IS NULL LIMIT 1`.execute(
    control.db,
  );
  if (waiting.rows.length === 0) return 0;
  const results = await control.withWriteRetry(
    () => control.batch(expireStatements(now, limit)),
    signal,
  );
  return results.at(-1)!.rowsAffected;
}

async function pruneEvents(
  control: ControlDb,
  before: number,
  limit: number,
  signal: AbortSignal,
): Promise<number> {
  const old =
    await sql`SELECT 1 FROM store_events WHERE received_at < ${before} LIMIT 1`.execute(
      control.db,
    );
  if (old.rows.length === 0) return 0;
  const result = await control.withWriteRetry(
    () =>
      control.run(
        sql`DELETE FROM store_events WHERE rowid IN (
          SELECT rowid FROM store_events WHERE received_at < ${before} LIMIT ${limit})`,
      ),
    signal,
  );
  return result.rowsAffected;
}

export function createStoreSubscriptionQueries(
  control: ControlDb,
  clock: Clock,
  policy: r<StoreBillingPolicy>,
) {
  return {
    /** Records one store event for its subscription and funds, pauses or restores its Space accordingly. */
    apply: (
      snapshot: r<StoreSnapshot>,
      options: r<ApplyOptions>,
      signal: AbortSignal,
    ) => applyEvent(control, clock.now(), policy, snapshot, options, signal),
    /** One owner's subscriptions, newest first by id. */
    list: (tenantId: string, page: r<SubscriptionsPage>) =>
      listFor(control, clock.now(), tenantId, page),
    /**
     * Claims up to `limit` subscriptions whose paid period ended, that no sweep asked the store about since
     * `askedBefore`, so two replicas do not ask about the same ones. They are still listed as paying, which
     * is why a subscription whose store answer never comes is lapsed by the caller.
     */
    claimDue: (limit: number, askedBefore: number, signal: AbortSignal) =>
      claimDue(control, clock.now(), limit, askedBefore, signal),
    /**
     * Claims up to `limit` Google Play subscriptions of deleted accounts that are waiting to be closed at the
     * store (P3-22) and that no sweep claimed since `askedBefore`.
     */
    claimClosing: (limit: number, askedBefore: number, signal: AbortSignal) =>
      claimClosing(control, clock.now(), limit, askedBefore, signal),
    /** Records that the store was told to stop charging for the subscription `id`. */
    markClosed: (id: string, signal: AbortSignal) =>
      markClosed(control, clock.now(), id, signal),
    /** Expires up to `limit` Spaces whose recovery ended; returns how many. */
    expire: (limit: number, signal: AbortSignal) =>
      expireDue(control, clock.now(), limit, signal),
    /** Removes up to `limit` notification ids recorded before `before`; returns how many. */
    pruneEvents: (before: number, limit: number, signal: AbortSignal) =>
      pruneEvents(control, before, limit, signal),
  };
}
