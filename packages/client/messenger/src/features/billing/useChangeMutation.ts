import type { StorePlanId } from "@common/contracts/plans";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ReadyAccount } from "../groups/api";
import { groupKeys } from "../groups/queries";
import { billingApi } from "./api";
import { changePlan, type ChangeOutcome } from "./change";
import type { StoreChoice } from "./config";
import type { StorePort } from "./store";

/**
 * Changing a Space's plan inside its store slot (BP-07, C134). A build without the store, or without an account, has
 * no subscription to change. The account's subscriptions are read again once it settles, so the Space's plan, or the
 * downgrade now waiting for the renewal, shows.
 */
export function useChangeMutation(
  account: r<ReadyAccount> | null,
  choice: r<StoreChoice> | null,
  store: StorePort,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (
      request: r<{ groupId: string; plan: StorePlanId }>,
    ): Promise<ChangeOutcome> => {
      if (choice === null || account === null)
        return { kind: "no_subscription" };
      return changePlan(
        {
          store,
          api: billingApi(account.api.client),
          ...choice,
          now: Date.now,
        },
        { ...request, accountId: account.userId },
      );
    },
    onSettled: () =>
      account === null
        ? undefined
        : queryClient.invalidateQueries({
            queryKey: groupKeys.subscriptions(account.userId),
          }),
  });
}
