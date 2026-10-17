import type { PurchaseRefusal } from "@common/contracts/http/billing";
import type { StorePlanId } from "@common/contracts/plans";
import { restoreCredit, type BillingApi } from "./credit";
import { changeDirection, type PlanChangeDirection } from "./direction";
import type { StoreChoice } from "./config";
import type { Subscription } from "./requests";
import type { StoreChangeResult, StorePort } from "./store";

/** How changing a Space's plan ended. */
export type ChangeOutcome =
  // An upgrade: the store applied it at once and the server follows it.
  | { kind: "changed"; plan: StorePlanId }
  // A downgrade: the store keeps the current plan until it renews (`at`), then renews as `plan`.
  | { kind: "scheduled"; plan: StorePlanId; at: number }
  | { kind: "cancelled" }
  // The store needs more before the change completes.
  | { kind: "pending" }
  | { kind: "refused"; reason: PurchaseRefusal }
  // The plan picked is the one the Space has.
  | { kind: "same_plan" }
  // No paying store subscription of this store account funds the Space (an operator grant, another store, a lapsed one).
  | { kind: "no_subscription" }
  // This store account does not hold the Space's subscription (it was bought with another one).
  | { kind: "not_held" }
  | { kind: "unavailable" }
  | { kind: "failed" };

type Deps = StoreChoice & {
  store: StorePort;
  api: BillingApi;
  now: () => number;
};

/** The store subscription that pays for the Space now: of this store, active or in grace, and not past its period. */
function funding(
  subscriptions: readonly r<Subscription>[],
  deps: r<Pick<Deps, "storeName" | "now">>,
  groupId: string,
): r<Subscription> | null {
  return (
    subscriptions.find(
      (one) =>
        one.groupId === groupId &&
        one.store === deps.storeName &&
        (one.state === "active" || one.state === "grace") &&
        one.accessUntil > deps.now(),
    ) ?? null
  );
}

/** What the store's answer to the change comes to once the purchase it gave (if any) has gone to the server. */
async function settle(
  deps: r<Deps>,
  bought: r<Extract<StoreChangeResult, { kind: "purchased" }>>,
  change: r<{ plan: StorePlanId; direction: PlanChangeDirection; at: number }>,
  signal?: AbortSignal,
): Promise<ChangeOutcome> {
  const outcome = await deps.api.submit(bought.proof, signal);
  if (outcome.kind === "refused")
    return { kind: "refused", reason: outcome.reason };
  if (outcome.kind === "pending" || outcome.kind === "unavailable")
    return { kind: outcome.kind };
  if (outcome.kind !== "verified") return { kind: "failed" };
  if (outcome.subscription.plan === change.plan) {
    await bought.finish();
    return { kind: "changed", plan: change.plan };
  }
  // The store gave back the transaction the Space already had: a downgrade waits for the renewal.
  return change.direction === "downgrade"
    ? { kind: "scheduled", plan: change.plan, at: change.at }
    : { kind: "failed" };
}

/**
 * Changes the plan of the Space `groupId` inside the store (BP-07, C134). The new plan is always the sibling of
 * the Space's current product in its own slot, never a new slot: another product of the slot's group on iOS, another
 * base plan of the slot's subscription on Android. An upgrade is applied by the store at once (Android prorates it)
 * and its transaction goes to the server, which changes the Space's plan; a downgrade only starts at the renewal, so
 * there is nothing to send, and the server learns of it by the store's notice. The store is told a transaction was
 * delivered only after the server accepted it.
 */
export async function changePlan(
  deps: r<Deps>,
  request: r<{ groupId: string; plan: StorePlanId; accountId: string }>,
  signal?: AbortSignal,
): Promise<ChangeOutcome> {
  const current = funding(
    await deps.api.subscriptions(signal),
    deps,
    request.groupId,
  );
  if (current === null) return { kind: "no_subscription" };
  const direction = changeDirection(current.plan, request.plan);
  if (direction === null) return { kind: "same_plan" };
  const from = deps.productFor(current.slot, current.plan);
  const to = deps.productFor(current.slot, request.plan);
  if (from === null || to === null) return { kind: "unavailable" };
  const bought = await deps.store.change({
    from,
    to,
    direction,
    accountId: request.accountId,
  });
  const at = current.accessUntil;
  switch (bought.kind) {
    case "scheduled":
      // Apple's notice is on its way; sending the transaction the Space still has gives the server Apple's
      // renewal record now, which names the plan that renews next.
      if (deps.storeName === "app_store") await restoreCredit(deps, signal);
      return { kind: "scheduled", plan: request.plan, at };
    case "purchased":
      return settle(
        deps,
        bought,
        { plan: request.plan, direction, at },
        signal,
      );
    // Changing is never a purchase the account already owns.
    case "already_owned":
      return { kind: "failed" };
    case "cancelled":
    case "pending":
    case "unavailable":
    case "failed":
    case "not_held":
      return { kind: bought.kind };
  }
}
