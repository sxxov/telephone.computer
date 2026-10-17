import { STORE_RESTORE_MAX } from "@common/contracts/limits";
import type {
  PurchaseRefusal,
  StorePurchase,
} from "@common/contracts/http/billing";
import type { StorePlanId } from "@common/contracts/plans";
import type { StoreChoice } from "./config";
import type { PurchaseOutcome, Subscription } from "./requests";
import { lowestFreeSlot } from "./slots";
import type { HeldPurchase, StorePort } from "./store";

/** What the server does with purchases; the app passes the real calls, tests fakes. */
export type BillingApi = {
  /** Sends the purchases the store holds, one answer each in the order sent. */
  restore: (
    purchases: readonly r<StorePurchase>[],
    signal?: AbortSignal,
  ) => Promise<readonly PurchaseOutcome[]>;
  submit: (
    purchase: r<StorePurchase>,
    signal?: AbortSignal,
  ) => Promise<PurchaseOutcome>;
  subscriptions: (signal?: AbortSignal) => Promise<readonly Subscription[]>;
};

/** How getting a Space to create ended. */
export type CreditOutcome =
  // The account has a subscription that can fund a Space the person has not created yet.
  | { kind: "ready" }
  | { kind: "cancelled" }
  // The store needs more before the purchase completes; nothing is entitled yet.
  | { kind: "pending" }
  | { kind: "refused"; reason: PurchaseRefusal }
  // The account's subscription already funds a Space, so this one cannot make another.
  | { kind: "already_subscribed" }
  // Every slot this build offers is held by an active subscription of the store account (C134).
  | { kind: "no_free_slot" }
  // The store or the server has no products for this build yet.
  | { kind: "unavailable" }
  // The store or the network failed; nothing was lost and trying again is safe.
  | { kind: "failed" };

/** What a restore found. */
export type RestoreOutcome =
  | { kind: "restored" }
  | { kind: "none" }
  | { kind: "pending" }
  | { kind: "other_account" }
  | { kind: "unavailable" };

type Deps = StoreChoice & {
  store: StorePort;
  api: BillingApi;
  now: () => number;
};

/** What sending the held purchases found: whether one leaves a Space to create, and why any did not count. */
type Held = {
  credit: boolean;
  pending: boolean;
  unavailable: boolean;
  /** The first reason the server refused one, or null. */
  refusal: PurchaseRefusal | null;
};

/**
 * Sends each purchase the store still holds and tells the store the verified ones were delivered (an
 * unacknowledged Google Play purchase is refunded after three days). A purchase the server refused or has not
 * completed stays unfinished, so the store hands it over again later. Sending is safe to repeat.
 */
async function deliverHeld(deps: r<Deps>, signal?: AbortSignal): Promise<Held> {
  const held = await deps.store.held(deps.productIds);
  const found: Held = {
    credit: false,
    pending: false,
    unavailable: false,
    refusal: null,
  };
  // One request for each batch the server takes; its answers come back in the order sent.
  for (let from = 0; from < held.length; from += STORE_RESTORE_MAX) {
    const batch = held.slice(from, from + STORE_RESTORE_MAX);
    const outcomes = await deps.api.restore(
      batch.map((purchase) => purchase.proof),
      signal,
    );
    for (const [index, purchase] of batch.entries()) {
      const outcome = outcomes[index];
      if (outcome?.kind === "verified") {
        await purchase.finish();
        found.credit ||= outcome.subscription.spaceAvailable;
      } else if (outcome?.kind === "pending") found.pending = true;
      else if (outcome?.kind === "unavailable") found.unavailable = true;
      else if (outcome?.kind === "refused") found.refusal ??= outcome.reason;
    }
  }
  return found;
}

/** Whether the account has a subscription that can fund a Space not yet created. */
const spaceAvailable = (subscriptions: readonly r<Subscription>[]) =>
  subscriptions.some((one) => one.spaceAvailable);

/** The answer a purchase the store already held gives when it leaves no Space to create, or null when none does. */
function heldOutcome(held: r<Held>): CreditOutcome | null {
  // A purchase the store holds that cannot become a Space is not bought again over.
  if (held.unavailable) return { kind: "unavailable" };
  if (held.pending) return { kind: "pending" };
  return held.refusal === null
    ? null
    : { kind: "refused", reason: held.refusal };
}

/**
 * Makes sure the account can create a Space (C129). What the store already holds is sent first, so a purchase
 * made earlier whose delivery failed is not bought twice, and a retry after a failure only finishes it. If
 * there is still no Space to create, the plan is bought in the lowest slot no active subscription of this store
 * account holds (C134), and its transaction goes to the server, which creates or extends the entitlement; the
 * store is told only after the server accepted it.
 */
export async function ensureCredit(
  deps: r<Deps>,
  request: r<{ plan: StorePlanId; accountId: string }>,
  signal?: AbortSignal,
): Promise<CreditOutcome> {
  const held = await deliverHeld(deps, signal);
  const subscriptions = await deps.api.subscriptions(signal);
  if (held.credit || spaceAvailable(subscriptions)) return { kind: "ready" };
  const stopped = heldOutcome(held);
  if (stopped !== null) return stopped;
  const slot = lowestFreeSlot(
    subscriptions,
    deps.storeName,
    deps.slots,
    deps.now(),
  );
  // A build with no slots has nothing to buy; one whose slots are all held says so.
  if (slot === null)
    return { kind: deps.slots === 0 ? "unavailable" : "no_free_slot" };
  const product = deps.productFor(slot, request.plan);
  if (product === null) return { kind: "unavailable" };
  const bought = await deps.store.purchase({
    ...product,
    accountId: request.accountId,
  });
  switch (bought.kind) {
    case "cancelled":
    case "pending":
    case "unavailable":
    case "failed":
      return { kind: bought.kind };
    case "already_owned": {
      // The account holds the subscription already: its own purchase was just sent, and funds a Space or not.
      return spaceAvailable(await deps.api.subscriptions(signal))
        ? { kind: "ready" }
        : { kind: "already_subscribed" };
    }
    case "purchased":
      return deliver(deps, bought, signal);
  }
}

async function deliver(
  deps: r<Deps>,
  bought: r<HeldPurchase>,
  signal?: AbortSignal,
): Promise<CreditOutcome> {
  const outcome = await deps.api.submit(bought.proof, signal);
  switch (outcome.kind) {
    case "verified":
      await bought.finish();
      return outcome.subscription.spaceAvailable
        ? { kind: "ready" }
        : { kind: "already_subscribed" };
    case "pending":
    case "unavailable":
      return { kind: outcome.kind };
    case "refused":
      return { kind: "refused", reason: outcome.reason };
    case "group_not_billable":
      return { kind: "failed" };
  }
}

/**
 * Restore purchases: sends what the store holds for the account. `restored` when that leaves a Space to create;
 * the other answers say why not, so the screen can tell the person.
 */
export async function restoreCredit(
  deps: r<Deps>,
  signal?: AbortSignal,
): Promise<RestoreOutcome> {
  const found = await deliverHeld(deps, signal);
  if (found.credit || spaceAvailable(await deps.api.subscriptions(signal)))
    return { kind: "restored" };
  if (found.unavailable) return { kind: "unavailable" };
  if (found.pending) return { kind: "pending" };
  return found.refusal === null ? { kind: "none" } : { kind: "other_account" };
}
