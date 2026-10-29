import {
  ListSubscriptionsResult,
  PlanBypass,
  PlanBypassResult,
  RestorePurchases,
  RestorePurchasesResult,
  SubmitPurchase,
  SubmitPurchaseResult,
  type PurchaseAnswer,
  type StorePurchase,
} from "@common/contracts/http/billing";
import { SUBSCRIPTION_PAGE_MAX } from "@common/contracts/limits";
import type { Type } from "arktype";
import type { ApiClient, ApiRoute } from "../../api/client";
import { call } from "../groups/requests";

function route<Req, Res extends Type>(
  method: ApiRoute<Req, Res>["method"],
  path: string,
  request: Type<Req> | null,
  response: Res,
): ApiRoute<Req, Res> {
  return { method, path, request, response };
}

/** The billing routes (`/v2/billing`). */
const billingRoutes = {
  submit: route(
    "POST",
    "/v2/billing/purchases",
    SubmitPurchase,
    SubmitPurchaseResult,
  ),
  restore: route(
    "POST",
    "/v2/billing/restore",
    RestorePurchases,
    RestorePurchasesResult,
  ),
  planBypass: route(
    "POST",
    "/v2/billing/plan-bypass",
    PlanBypass,
    PlanBypassResult,
  ),
  subscriptions: route(
    "GET",
    `/v2/billing/subscriptions?limit=${String(SUBSCRIPTION_PAGE_MAX)}`,
    null,
    ListSubscriptionsResult,
  ),
};

export type Subscription = Extract<
  PurchaseAnswer,
  { kind: "verified" }
>["subscription"];

/** What the server made of one purchase. */
export type PurchaseOutcome = PurchaseAnswer | { kind: "group_not_billable" };

/** A subscription's declared fields only: the cache keeps no field this app did not read. */
function subscriptionOf(item: r<Subscription>): Subscription {
  return {
    subscriptionId: item.subscriptionId,
    store: item.store,
    productId: item.productId,
    plan: item.plan,
    slot: item.slot,
    state: item.state,
    accessUntil: item.accessUntil,
    pendingPlan: item.pendingPlan,
    groupId: item.groupId,
    spaceAvailable: item.spaceAvailable,
  };
}

function answerOf(body: r<PurchaseOutcome>): PurchaseOutcome {
  if (body.kind === "verified")
    return {
      kind: "verified",
      subscription: subscriptionOf(body.subscription),
    };
  if (body.kind === "refused") return { kind: "refused", reason: body.reason };
  return { kind: body.kind };
}

/** Sends one purchase the store gave the app; the server checks it with the store. */
export async function submitPurchase(
  client: ApiClient,
  purchase: r<StorePurchase>,
  signal?: AbortSignal,
): Promise<PurchaseOutcome> {
  return answerOf(
    await call(client, billingRoutes.submit, { purchase }, signal),
  );
}

/**
 * Sends a purchase the store gave the app to fund the paused Space `groupId` (Resubscribe, P3-22): a Google Play
 * replacement is a new subscription, which only this names for the Space. The server funds the Space or answers
 * `group_not_billable`; either way the purchase is recorded.
 */
export async function submitPurchaseForSpace(
  client: ApiClient,
  purchase: r<StorePurchase>,
  groupId: string,
  signal?: AbortSignal,
): Promise<PurchaseOutcome> {
  return answerOf(
    await call(client, billingRoutes.submit, { purchase, groupId }, signal),
  );
}

/** Sends the purchases the store still holds, one answer each in the order sent. */
export async function restorePurchases(
  client: ApiClient,
  purchases: readonly r<StorePurchase>[],
  signal?: AbortSignal,
): Promise<readonly PurchaseOutcome[]> {
  const body = await call(client, billingRoutes.restore, { purchases }, signal);
  return body.results.map(answerOf);
}

/** The caller's store subscriptions, newest first. One page: a person has a handful, never a hundred. */
export async function readSubscriptions(
  client: ApiClient,
  signal?: AbortSignal,
): Promise<readonly Subscription[]> {
  const body = await call(
    client,
    billingRoutes.subscriptions,
    undefined,
    signal,
  );
  return body.items.map(subscriptionOf);
}

/**
 * Asks the staging API whether this number (E.164) is on its plan allowlist (C150). True when the API has made a Space
 * available with no purchase; false when nothing applies, which is every answer a production API gives.
 */
export async function claimPlanBypass(
  client: ApiClient,
  phone: string,
  signal?: AbortSignal,
): Promise<boolean> {
  const body = await call(client, billingRoutes.planBypass, { phone }, signal);
  return body.kind === "granted";
}
