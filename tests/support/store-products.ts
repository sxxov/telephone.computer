import { STORE_PLAN_IDS, storeProductIds } from "@common/contracts/plans";
import {
  parseStoreProducts,
  type StoreProducts,
} from "@server/api/billing/products";

/** The slots the test stores sell: two, so a test can fill one and buy another. */
export const TEST_SLOTS = 2;

/**
 * The `STORE_PRODUCTS` setting for the canonical products of the first `slots` slots, as the owner would write it,
 * for both stores or just `only` one.
 */
export function storeProductsSetting(
  slots = TEST_SLOTS,
  only: "app_store" | "google_play" | null = null,
): string {
  const appStore: Record<string, [string, number]> = {};
  const googlePlay: Record<string, Record<string, [string, number]>> = {};
  for (let slot = 1; slot <= slots; slot += 1)
    for (const plan of STORE_PLAN_IDS) {
      const ids = storeProductIds(slot, plan);
      appStore[ids.appStore] = [plan, slot];
      (googlePlay[ids.googlePlay.product] ??= {})[ids.googlePlay.basePlan] = [
        plan,
        slot,
      ];
    }
  return JSON.stringify({
    ...(only === "google_play" ? {} : { app_store: appStore }),
    ...(only === "app_store" ? {} : { google_play: googlePlay }),
  });
}

/** The parsed products of the test setting. */
export function testStoreProducts(slots = TEST_SLOTS): StoreProducts {
  const products = parseStoreProducts(storeProductsSetting(slots));
  if (products === null) throw new Error("The test products do not parse");
  return products;
}
