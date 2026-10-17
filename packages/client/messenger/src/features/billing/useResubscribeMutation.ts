import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ReadyAccount } from "../groups/api";
import { groupKeys } from "../groups/queries";
import { productFor, type BillingConfig } from "./config";
import { readSubscriptions, submitPurchaseForSpace } from "./requests";
import {
  productForSpace,
  resubscribeSpace,
  type ResubscribeOutcome,
} from "./resubscribe";
import type { StorePort } from "./store";

/**
 * Resubscribe (P3-22): pays a paused Space again, naming it, with the product it was last paid with (else the Space
 * plan billed monthly). A build without the store, or without an account, has nothing to buy. The account's group
 * reads are read again once it settles, so a restored Space reads active.
 */
export function useResubscribeMutation(
  account: r<ReadyAccount> | null,
  config: r<BillingConfig>,
  store: StorePort,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (groupId: string): Promise<ResubscribeOutcome> => {
      if (config.mode !== "store" || account === null)
        return { kind: "unavailable" };
      const { client } = account.api;
      const productIds = new Set(config.products.values());
      const productId = productForSpace(
        await readSubscriptions(client),
        groupId,
        productIds,
        productFor(config, "space", "monthly"),
      );
      if (productId === null) return { kind: "unavailable" };
      return resubscribeSpace(
        {
          store,
          api: {
            fund: (purchase, space, signal) =>
              submitPurchaseForSpace(client, purchase, space, signal),
          },
          productIds,
        },
        { productId, accountId: account.userId, groupId },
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
