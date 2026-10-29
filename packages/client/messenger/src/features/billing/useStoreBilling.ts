import type { StorePlanId } from "@common/contracts/plans";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { storeOf } from "../../lib/platform/store";
import { useTheme } from "../../ui/theme/useTheme";
import type { PaidAccount } from "../groups/api";
import { planOffers } from "../groups/plans";
import { billingApi } from "./api";
import { bypassGrants } from "./bypass";
import { liveBillingConfig, storeChoice } from "./config";
import {
  ensureCredit,
  restoreCredit,
  type CreditOutcome,
  type RestoreOutcome,
} from "./credit";
import { createExpoIapStore } from "./expo-iap-store";
import { planPrices } from "./prices";
import { canResubscribe, type ResubscribeOutcome } from "./resubscribe";
import { resubscribeText } from "./text";
import { useChangeMutation } from "./useChangeMutation";
import { useResubscribeMutation } from "./useResubscribeMutation";

/**
 * Buying a Space's subscription from the screens (C129). `mode` says how this build pays: through the native
 * store, or with the operator's pilot grant (an end-to-end build). In store mode `buy` runs the store's purchase
 * for the plan in the lowest free slot of the store account (C134), sends the transaction to the server, and
 * resolves `ready` when a Space can be created; `restore` sends what the store still holds; `resubscribe` pays a
 * paused Space again (P3-22); `change` moves a Space to another plan of its own slot (BP-07). `buy` first lets a
 * staging build's allowlisted WhatsApp number through with no purchase (C150). Each resolves with an
 * outcome for each expected result and throws only for a failed request (the screen shows it). `plans` is the
 * catalogue's copy with the store's localised prices, as they arrive.
 */
export function useStoreBilling(paid: PaidAccount) {
  const { platform } = useTheme();
  const config = useMemo(() => liveBillingConfig(), []);
  const choice = useMemo(
    () => (config.mode === "store" ? storeChoice(config, platform) : null),
    [config, platform],
  );
  const store = useMemo(() => createExpoIapStore(platform), [platform]);
  const account = paid.kind === "ready" ? paid.account : null;
  const deps = () => {
    if (account === null || choice === null)
      throw new Error("Store billing needs a signed-in account");
    const api = billingApi(account.api.client);
    return { store, api, ...choice, now: Date.now };
  };
  const buy = useMutation({
    mutationFn: async (
      request: r<{ plan: StorePlanId; phone?: string | null }>,
    ): Promise<CreditOutcome> => {
      if (account === null) return { kind: "ready" };
      // A staging build's listed number needs no purchase (C150), in a store build and a pilot build alike.
      const api = billingApi(account.api.client);
      if (await bypassGrants(api, request.phone ?? null))
        return { kind: "ready" };
      if (choice === null) return { kind: "ready" };
      return ensureCredit(deps(), {
        plan: request.plan,
        accountId: account.userId,
      });
    },
  });
  const resubscribe = useResubscribeMutation(account, choice, store);
  const change = useChangeMutation(account, choice, store);
  const restore = useMutation({
    mutationFn: async (): Promise<RestoreOutcome> =>
      choice !== null && account !== null
        ? restoreCredit(deps())
        : { kind: "none" },
  });
  const prices = useQuery({
    queryKey: ["store-prices", platform, choice?.slots ?? 0],
    queryFn: () => (choice === null ? {} : planPrices(store, choice)),
    enabled: choice !== null && choice.slots > 0,
    staleTime: Infinity,
  });
  return {
    platform,
    /** The store this phone buys from. */
    storeName: storeOf(platform),
    mode: config.mode,
    /** The plans to show, from the catalogue, with each one's store price once the store has given it. */
    plans: planOffers(prices.data ?? {}, prices.isLoading),
    /** Whether the build has a store product for the plan; always true for a pilot build. */
    offers: (plan: StorePlanId) =>
      choice === null || choice.productFor(1, plan) !== null,
    busy:
      buy.isPending ||
      restore.isPending ||
      resubscribe.isPending ||
      change.isPending,
    buy: buy.mutateAsync,
    restore: restore.mutateAsync,
    /** Moves the Space `groupId` to another plan of its slot in the store (BP-07); resolves with how it ended. */
    change: change.mutateAsync,
    /** Whether the Space can be paid again from here: paused, and the person owns it. */
    canResubscribe,
    /** Pays the paused Space `groupId` again through the store (P3-22); resolves with how it ended. */
    resubscribe: resubscribe.mutateAsync,
    /** How a resubscribe ended, in words; "" when nothing needs saying (the person cancelled). */
    resubscribeWords: (outcome: r<ResubscribeOutcome>) =>
      resubscribeText(outcome, platform),
  };
}
