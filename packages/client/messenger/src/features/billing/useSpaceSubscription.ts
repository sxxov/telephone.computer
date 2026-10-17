import { useQuery } from "@tanstack/react-query";
import { usePaidAccount } from "../groups/api";
import { groupKeys } from "../groups/queries";
import { readSubscriptions, type Subscription } from "./requests";

/** What the Plans screen reads of the subscription that funds a Space. */
export type SpaceSubscription = Pick<
  Subscription,
  "plan" | "slot" | "store" | "state" | "accessUntil" | "pendingPlan"
>;

/** A paying subscription is the one that funds the Space now; a replaced or lapsed one is only history. */
function paying(one: r<Pick<Subscription, "state">>): boolean {
  return one.state === "active" || one.state === "grace";
}

/**
 * The store subscription that funds a Space (C134), and whether the account's subscriptions are known yet:
 * `subscription` is null when the account has none for the Space (an operator's grant has no store subscription)
 * or while they are not known. Kept under the account's groups, so a `group_entitlement` feed entry (a plan changed
 * in the store) reads it again.
 */
export function useSpaceSubscription(groupId: string): {
  loading: boolean;
  subscription: SpaceSubscription | null;
} {
  const paid = usePaidAccount();
  const account = paid.kind === "ready" ? paid.account : null;
  const subscriptions = useQuery({
    queryKey: groupKeys.subscriptions(account?.userId ?? ""),
    queryFn: ({ signal }) => {
      if (account === null) throw new Error("Subscriptions need an account");
      return readSubscriptions(account.api.client, signal);
    },
    enabled: account !== null,
  });
  const funding = subscriptions.data?.filter((one) => one.groupId === groupId);
  return {
    // Until the subscriptions are known (still reading, or the read failed) nothing is said about the Space's plan.
    loading: subscriptions.data === undefined,
    subscription: funding?.find(paying) ?? funding?.[0] ?? null,
  };
}
