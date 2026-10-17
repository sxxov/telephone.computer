import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ReadyAccount } from "../groups/api";
import { groupKeys } from "../groups/queries";
import type { StoreChoice } from "./config";
import { readSubscriptions, submitPurchaseForSpace } from "./requests";
import {
  productForSpace,
  resubscribeSpace,
  type ResubscribeOutcome,
} from "./resubscribe";
import type { StorePort } from "./store";

/**
 * Resubscribe (P3-22): pays a paused Space again, naming it, with the plan it was last paid with (else Personal), in
 * the lowest free slot (C134). A build without the store, or without an account, has nothing to buy. The account's
 * group reads are read again once it settles, so a restored Space reads active.
 */
export function useResubscribeMutation(
  account: r<ReadyAccount> | null,
  choice: r<StoreChoice> | null,
  store: StorePort,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (groupId: string): Promise<ResubscribeOutcome> => {
      if (choice === null || account === null) return { kind: "unavailable" };
      const { client } = account.api;
      const product = productForSpace(
        await readSubscriptions(client),
        groupId,
        choice,
        Date.now(),
      );
      if (product === null) return { kind: "unavailable" };
      return resubscribeSpace(
        {
          store,
          api: {
            fund: (purchase, space, signal) =>
              submitPurchaseForSpace(client, purchase, space, signal),
          },
          productIds: choice.productIds,
        },
        { ...product, accountId: account.userId, groupId },
      );
    },
    onSettled: () =>
      account === null
        ? undefined
        : queryClient.invalidateQueries({
            queryKey: groupKeys.account(account.userId),
          }),
  });
}
