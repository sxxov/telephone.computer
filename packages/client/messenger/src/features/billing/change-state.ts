import type { StoreName } from "@common/contracts/http/billing";
import type { StorePlanId } from "@common/contracts/plans";
import type { SpaceSubscription } from "./useSpaceSubscription";

/** Why the app does not change this Space's plan: there is no store subscription to change, or it is not this store's, or it has ended. */
export type FixedReason = "granted" | "other_store" | "inactive";

/** What the Plans screen of a Space can do about its plan (BP-07, C134). */
export type ChangeAvailability =
  // The subscriptions are not known yet: nothing is offered and nothing is said.
  | { kind: "loading" }
  | { kind: "fixed"; reason: FixedReason }
  // The plan changes in this store. `pending` is the downgrade the store holds until the renewal at `at`.
  | {
      kind: "store";
      pending: { plan: StorePlanId; at: number } | null;
    };

type Input = {
  loading: boolean;
  subscription: r<SpaceSubscription> | null;
  /** The store this phone buys from. */
  storeName: StoreName;
  /** A pilot build funds Spaces by the operator's grant, not by the store. */
  pilot: boolean;
  now: number;
};

/**
 * Whether the Space's plan can be changed here. Only a paying subscription of this phone's own store can: an
 * operator's grant (pilot builds, enterprise, staging) has none, a subscription of the other store is changed in
 * that store, and one that ended funds nothing to change.
 */
export function changeAvailability(input: r<Input>): ChangeAvailability {
  const { subscription } = input;
  if (input.pilot) return { kind: "fixed", reason: "granted" };
  if (input.loading) return { kind: "loading" };
  if (subscription === null) return { kind: "fixed", reason: "granted" };
  if (subscription.store !== input.storeName)
    return { kind: "fixed", reason: "other_store" };
  const paying =
    (subscription.state === "active" || subscription.state === "grace") &&
    subscription.accessUntil > input.now;
  if (!paying) return { kind: "fixed", reason: "inactive" };
  const { pendingPlan } = subscription;
  return {
    kind: "store",
    pending:
      pendingPlan === null || pendingPlan === subscription.plan
        ? null
        : { plan: pendingPlan, at: subscription.accessUntil },
  };
}
