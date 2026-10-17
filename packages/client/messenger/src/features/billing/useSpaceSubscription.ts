import { useQuery } from "@tanstack/react-query";
import { usePaidAccount } from "../groups/api";
import { groupKeys } from "../groups/queries";
import { readSubscriptions, type Subscription } from "./requests";

/**
 * The store subscription that funds a Space (C134): null when the account has none for it (an operator's grant
 * has no store subscription) or while it is being read. Kept under the account's groups, so a `group_entitlement`
 * feed entry (a plan changed in the store) reads it again.
 */
export function useSpaceSubscription(
  groupId: string,
): Pick<Subscription, "plan" | "slot" | "store"> | null {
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
  return subscriptions.data?.find((one) => one.groupId === groupId) ?? null;
}
