import { useMutation } from "@tanstack/react-query";
import { useMemo } from "react";
import { useTheme } from "../../ui/theme/useTheme";
import type { PaidAccount } from "../groups/api";
import type { Period, PlanKey } from "../groups/plans";
import { liveBillingConfig, productFor } from "./config";
import {
  ensureCredit,
  restoreCredit,
  type BillingApi,
  type CreditOutcome,
  type RestoreOutcome,
} from "./credit";
import { createExpoIapStore } from "./expo-iap-store";
import {
  readSubscriptions,
  restorePurchases,
  submitPurchase,
} from "./requests";
import { canResubscribe, type ResubscribeOutcome } from "./resubscribe";
import { resubscribeText } from "./text";
import { useResubscribeMutation } from "./useResubscribeMutation";

/**
 * Buying a Space's subscription from the screens (C129). `mode` says how this build pays: through the native
 * store, or with the operator's pilot grant (an end-to-end build). In store mode `buy` runs the store's purchase
 * for the plan and period, sends the transaction to the server, and resolves `ready` when a Space can be
 * created; `restore` sends what the store still holds; `resubscribe` pays a paused Space again (P3-22). Each
 * resolves with an outcome for each expected result and throws only for a failed request (the screen shows it).
 */
export function useStoreBilling(paid: PaidAccount) {
  const { platform } = useTheme();
  const config = useMemo(() => liveBillingConfig(platform), [platform]);
  const store = useMemo(() => createExpoIapStore(platform), [platform]);
  const account = paid.kind === "ready" ? paid.account : null;
  const deps = () => {
    if (account === null || config.mode !== "store")
      throw new Error("Store billing needs a signed-in account");
    const api: BillingApi = {
      restore: (purchases, signal) =>
        restorePurchases(account.api.client, purchases, signal),
      submit: (proof, signal) =>
        submitPurchase(account.api.client, proof, signal),
      subscriptions: (signal) => readSubscriptions(account.api.client, signal),
    };
    return { store, api, productIds: new Set(config.products.values()) };
  };
  const buy = useMutation({
    mutationFn: async (
      choice: r<{ plan: PlanKey; period: Period }>,
    ): Promise<CreditOutcome> => {
      if (config.mode !== "store" || account === null) return { kind: "ready" };
      const productId = productFor(config, choice.plan, choice.period);
      if (productId === null) return { kind: "unavailable" };
      return ensureCredit(deps(), { productId, accountId: account.userId });
    },
  });
  const resubscribe = useResubscribeMutation(account, config, store);
  const restore = useMutation({
    mutationFn: async (): Promise<RestoreOutcome> =>
      config.mode === "store" && account !== null
        ? restoreCredit(deps())
        : { kind: "none" },
  });
  return {
    platform,
    mode: config.mode,
    /** Whether the build has a store product for the plan and period; always true for a pilot build. */
    offers: (plan: PlanKey, period: Period) =>
      config.mode === "pilot" || productFor(config, plan, period) !== null,
    busy: buy.isPending || restore.isPending || resubscribe.isPending,
    buy: buy.mutateAsync,
    restore: restore.mutateAsync,
    /** Whether the Space can be paid again from here: paused, and the person owns it. */
    canResubscribe,
    /** Pays the paused Space `groupId` again through the store (P3-22); resolves with how it ended. */
    resubscribe: resubscribe.mutateAsync,
    /** How a resubscribe ended, in words; "" when nothing needs saying (the person cancelled). */
    resubscribeWords: (outcome: r<ResubscribeOutcome>) =>
      resubscribeText(outcome, platform),
  };
}
