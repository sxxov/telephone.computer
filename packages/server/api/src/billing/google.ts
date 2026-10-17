import type {
  PurchaseRefusal,
  SubscriptionState,
} from "@common/contracts/http/billing";
import { monthBefore } from "@common/contracts/plans";
import type { StoreSnapshot } from "@server/common/control-db/queries/store-subscriptions";
import type { createLogger } from "@server/common/platform/logger";
import { type } from "arktype";
import type { PlanSlot } from "./products";
import type { NotificationCheck, StoreCheck, StoreVerifier } from "./types";

/** The fields this server reads of Play's `SubscriptionPurchaseV2`; the base plan names which plan of the slot was bought. */
const PlaySubscription = type({
  subscriptionState: "string",
  lineItems: type({
    productId: "string > 0",
    expiryTime: "string",
    "offerDetails?": { "basePlanId?": "string" },
  })
    .array()
    .atLeastLength(1),
  "linkedPurchaseToken?": "string > 0",
  "externalAccountIdentifiers?": { "obfuscatedExternalAccountId?": "string" },
  "testPurchase?": "object",
});
type PlaySubscription = typeof PlaySubscription.infer;

/** The Play Developer API as the verifier calls it; the adapter holds the service account and the HTTP. */
export interface PlayDeveloperApi {
  /** `purchases.subscriptionsv2.get`: the purchase's JSON, or null when Play knows no such token. */
  subscription(token: string, signal: AbortSignal): Promise<unknown>;
  /**
   * `purchases.subscriptionsv2.cancel` as the developer: Play stops charging the person (the subscription cannot
   * be restored). `gone` when Play has nothing to cancel under the token.
   */
  cancel(token: string, signal: AbortSignal): Promise<"cancelled" | "gone">;
}

/** The notification types (SubscriptionNotification) whose meaning the purchase state alone does not give. */
const NOTIFICATION_REVOKED = 12;

/** The body of a Real-time Developer Notification, as Pub/Sub carries it. */
export const DeveloperNotification = type({
  packageName: "string > 0",
  "subscriptionNotification?": {
    notificationType: "number.integer",
    purchaseToken: "string > 0",
  },
  "voidedPurchaseNotification?": {
    purchaseToken: "string > 0",
    productType: "number.integer",
  },
  "testNotification?": "object",
  "oneTimeProductNotification?": "object",
});
export type DeveloperNotification = typeof DeveloperNotification.infer;

type GoogleConfig = {
  packageName: string;
  /** The subscription products this app sells, each with its base plans' plan and slot (C134). */
  products: ReadonlyMap<string, ReadonlyMap<string, PlanSlot>>;
  allowSandbox: boolean;
};

type Logger = r<ReturnType<typeof createLogger>>;
type Paid = {
  state: SubscriptionState;
  accessUntil: number;
};

/** What Play says the purchase's state is, or null while the payment is not complete. */
function stateOf(
  purchase: r<PlaySubscription>,
  expiresAt: number,
  now: number,
): Paid | null {
  switch (purchase.subscriptionState) {
    // A cancelled subscription still has access until the paid period ends.
    case "SUBSCRIPTION_STATE_ACTIVE":
    case "SUBSCRIPTION_STATE_CANCELED":
      return { state: "active", accessUntil: expiresAt };
    // In grace Play keeps the access and moves the expiry to the end of the grace period.
    case "SUBSCRIPTION_STATE_IN_GRACE_PERIOD":
      return { state: "grace", accessUntil: expiresAt };
    // On hold, paused or expired: no access now, whatever expiry Play still names.
    case "SUBSCRIPTION_STATE_ON_HOLD":
    case "SUBSCRIPTION_STATE_PAUSED":
    case "SUBSCRIPTION_STATE_EXPIRED":
      return { state: "lapsed", accessUntil: Math.min(expiresAt, now) };
    default:
      return null;
  }
}

type GoogleDeps = {
  config: r<GoogleConfig>;
  api: r<PlayDeveloperApi>;
  clock: { now: () => number };
  logger: Logger;
};

type Read =
  | {
      kind: "found";
      purchase: PlaySubscription;
      expiresAt: number;
      product: PlanSlot;
    }
  | { kind: "missing" }
  | { kind: "refused"; reason: PurchaseRefusal };

/** Reads the purchase token at Play and checks it is a subscription to one of this app's products. */
async function read(
  deps: r<GoogleDeps>,
  token: string,
  signal: AbortSignal,
): Promise<Read> {
  const body = await deps.api.subscription(token, signal);
  if (body === null) return { kind: "missing" };
  const purchase = PlaySubscription(body);
  if (purchase instanceof type.errors) {
    deps.logger.warn("billing.proof_refused", {
      kind: "google_play",
      code: "payload",
    });
    return { kind: "refused", reason: "invalid_proof" };
  }
  const first = purchase.lineItems[0]!;
  const expiresAt = Date.parse(first.expiryTime);
  if (!Number.isSafeInteger(expiresAt))
    return { kind: "refused", reason: "invalid_proof" };
  const basePlan = first.offerDetails?.basePlanId;
  const product =
    basePlan === undefined
      ? undefined
      : deps.config.products.get(first.productId)?.get(basePlan);
  if (product === undefined)
    return { kind: "refused", reason: "unknown_product" };
  if (purchase.testPurchase !== undefined && !deps.config.allowSandbox)
    return { kind: "refused", reason: "sandbox_refused" };
  return { kind: "found", purchase, expiresAt, product };
}

/** The payer: the account id the app gave Play when it started the purchase. */
function payerOf(purchase: r<PlaySubscription>): string | null {
  return (
    purchase.externalAccountIdentifiers?.obfuscatedExternalAccountId?.toLowerCase() ??
    null
  );
}

/**
 * The purchase as a check: verified for the payer `tenantOf` names, with the state `override` (a refund or a
 * revocation Play announced) or the state Play reports, or pending while the payment is not complete.
 */
async function check(
  deps: r<GoogleDeps>,
  token: string,
  tenantOf: (purchase: r<PlaySubscription>) => string | null,
  override: SubscriptionState | null,
  signal: AbortSignal,
): Promise<StoreCheck | { kind: "missing" }> {
  const found = await read(deps, token, signal);
  if (found.kind !== "found") return found;
  const { purchase, expiresAt, product } = found;
  const now = deps.clock.now();
  const owner = tenantOf(purchase);
  if (owner === null) return { kind: "refused", reason: "wrong_account" };
  const paid =
    override === null
      ? stateOf(purchase, expiresAt, now)
      : { state: override, accessUntil: Math.min(expiresAt, now) };
  if (paid === null)
    return purchase.subscriptionState === "SUBSCRIPTION_STATE_PENDING"
      ? { kind: "pending" }
      : { kind: "refused", reason: "invalid_proof" };
  return {
    kind: "verified",
    snapshot: {
      store: "google_play",
      storeRef: token,
      tenantId: owner,
      productId: purchase.lineItems[0]!.productId,
      plan: product.plan,
      slot: product.slot,
      state: paid.state,
      accessUntil: paid.accessUntil,
      // Play gives the end of the period; the plans bill monthly, so it began a month before.
      periodStart: monthBefore(expiresAt),
      periodEnd: expiresAt,
      eventAt: now,
      replaces: purchase.linkedPurchaseToken ?? null,
      // Play names no plan for a deferred base plan change (its replacement carries a product, not a base plan).
      pendingPlan: null,
    },
  };
}

/** A Real-time Developer Notification: Play only says a token changed, so the token is read again. */
async function readNotification(
  deps: r<GoogleDeps>,
  eventId: string,
  body: r<DeveloperNotification>,
  signal: AbortSignal,
): Promise<NotificationCheck> {
  if (body.packageName !== deps.config.packageName)
    return { kind: "refused", reason: "wrong_app" };
  const changed = body.subscriptionNotification;
  const voided = body.voidedPurchaseNotification;
  // A one-time product's notification and the test ping change no subscription.
  if (changed === undefined && voided?.productType !== 1)
    return { kind: "ignored" };
  const token = changed?.purchaseToken ?? voided!.purchaseToken;
  let override: SubscriptionState | null = null;
  if (voided !== undefined) override = "refunded";
  else if (changed?.notificationType === NOTIFICATION_REVOKED)
    override = "revoked";
  const checked = await check(deps, token, payerOf, override, signal);
  if (checked.kind === "missing" || checked.kind === "pending")
    return { kind: "ignored" };
  if (checked.kind === "refused")
    return checked.reason === "wrong_account" ? { kind: "ignored" } : checked;
  return { kind: "event", eventId, snapshot: checked.snapshot };
}

/**
 * Google Play verification (C129). Play has no signed receipt: the purchase token is looked up with the
 * Play Developer API (`purchases.subscriptionsv2`, through the injected client), and what it returns is then
 * checked against this app's package name, its product ids and the sandbox setting. Real-time Developer
 * Notifications only say a token changed, so each one is answered by reading the token again.
 */
export function createGoogleVerifier(deps: r<GoogleDeps>) {
  return {
    async verifyPurchase(
      purchaseToken: string,
      userId: string,
      signal: AbortSignal,
    ): Promise<StoreCheck> {
      const checked = await check(
        deps,
        purchaseToken,
        (purchase) =>
          payerOf(purchase) === userId.toLowerCase() ? userId : null,
        null,
        signal,
      );
      return checked.kind === "missing"
        ? { kind: "refused", reason: "invalid_proof" }
        : checked;
    },
    async current(
      ref: string,
      tenantId: string,
      signal: AbortSignal,
    ): Promise<StoreCheck | null> {
      const checked = await check(deps, ref, () => tenantId, null, signal);
      return checked.kind === "missing" ? null : checked;
    },
    notification: (
      eventId: string,
      body: r<DeveloperNotification>,
      signal: AbortSignal,
    ) => readNotification(deps, eventId, body, signal),
    /**
     * Stops Play charging for a subscription whose payer deleted their account (P3-22). A failure to reach Play,
     * or to be let in, is thrown so the caller tries again.
     */
    close: (token: string, signal: AbortSignal) =>
      deps.api.cancel(token, signal),
  } satisfies StoreVerifier & {
    notification: (
      eventId: string,
      body: r<DeveloperNotification>,
      signal: AbortSignal,
    ) => Promise<NotificationCheck>;
    close: (
      token: string,
      signal: AbortSignal,
    ) => Promise<"cancelled" | "gone">;
  };
}
export type GoogleVerifier = ReturnType<typeof createGoogleVerifier>;
