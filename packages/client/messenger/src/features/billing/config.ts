import type { StoreName } from "@common/contracts/http/billing";
import { STORE_SLOTS_MAX } from "@common/contracts/limits";
import {
  STORE_PLAN_IDS,
  storeProductIds,
  type StorePlanId,
} from "@common/contracts/plans";
import { storeOf } from "../../lib/platform/store";

/** A subscription of a store: its product id, and for Play the base plan of the product that is the plan. */
export type StoreProduct = {
  productId: string;
  /** Google Play's base plan id; null on the App Store, where each plan is its own product. */
  basePlan: string | null;
};

/**
 * How a build pays for a Space (C129). `store` buys through the App Store or Google Play and sends the
 * transaction to the server; `pilot` keeps the operator-granted test entitlement, for the end-to-end stack
 * and local runs while the owner has no store products yet. `slots` is how many store slots the owner has
 * created in the store consoles (C134): products are `space<N>.<plan>`, so a build offers slots 1 to `slots`,
 * and a store build with none buys nothing.
 */
export type BillingConfig =
  { mode: "pilot" } | { mode: "store"; slots: number };

/** The slots the build setting names: a whole number from 0 to the most a store account holds, else 0. */
function parseSlots(text: string | undefined): number {
  const slots = /^\d{1,2}$/.test(text ?? "") ? Number(text) : 0;
  return slots <= STORE_SLOTS_MAX ? slots : 0;
}

/** The mode from the build's settings: `EXPO_PUBLIC_PILOT_GRANTS=1` turns the pilot grant on, anything else is the store. */
function billingConfig(
  settings: r<{ pilot: string | undefined; slots: string | undefined }>,
): BillingConfig {
  return settings.pilot === "1"
    ? { mode: "pilot" }
    : { mode: "store", slots: parseSlots(settings.slots) };
}

/** This build's mode. The settings are read by name so the bundler can embed them. */
export function liveBillingConfig(): BillingConfig {
  return billingConfig({
    pilot: process.env.EXPO_PUBLIC_PILOT_GRANTS,
    slots: process.env.EXPO_PUBLIC_STORE_SLOTS,
  });
}

/**
 * Whether this is a staging build (`EXPO_PUBLIC_STAGING_PLAN_BYPASS=1`, C150): it asks the API before a Space is bought
 * or created whether its linked WhatsApp number is on the staging allowlist. A build without it never sends the number.
 * The setting is read by name so the bundler can embed it.
 */
export function liveStagingBypass(): boolean {
  return process.env.EXPO_PUBLIC_STAGING_PLAN_BYPASS === "1";
}

/** What a store build buys, for one platform: the store, its slots, and the product of a plan in a slot. */
export type StoreChoice = {
  storeName: StoreName;
  slots: number;
  /** The product of the plan in the slot, or null when the build has no such slot. */
  productFor: (slot: number, plan: StorePlanId) => StoreProduct | null;
  /** Every product id the build can buy, to pick this build's purchases out of what the store holds. */
  productIds: ReadonlySet<string>;
};

/** The products of slots 1 to `slots` on this platform, by the scheme of C134 (`space<N>.<plan>`; Play: `space<N>` and its base plans). */
export function storeChoice(
  config: r<Extract<BillingConfig, { mode: "store" }>>,
  platform: "ios" | "android",
): StoreChoice {
  const productFor = (slot: number, plan: StorePlanId): StoreProduct | null => {
    if (!Number.isInteger(slot) || slot < 1 || slot > config.slots) return null;
    const ids = storeProductIds(slot, plan);
    return platform === "ios"
      ? { productId: ids.appStore, basePlan: null }
      : {
          productId: ids.googlePlay.product,
          basePlan: ids.googlePlay.basePlan,
        };
  };
  const productIds = new Set<string>();
  for (let slot = 1; slot <= config.slots; slot += 1)
    for (const plan of STORE_PLAN_IDS) {
      const product = productFor(slot, plan);
      if (product !== null) productIds.add(product.productId);
    }
  return {
    storeName: storeOf(platform),
    slots: config.slots,
    productFor,
    productIds,
  };
}
