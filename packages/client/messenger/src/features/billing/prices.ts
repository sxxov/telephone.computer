import { STORE_PLAN_IDS, type StorePlanId } from "@common/contracts/plans";
import type { StoreChoice } from "./config";
import { priceKey, type StorePort } from "./store";

/**
 * The store's localised monthly price of each plan it lists (C134). A plan costs the same in every slot, so the
 * first slot's products are asked; a build with no slots, or a store that cannot be reached, gives none.
 */
export async function planPrices(
  store: StorePort,
  choice: r<Pick<StoreChoice, "productFor">>,
): Promise<Partial<Record<StorePlanId, string>>> {
  const wanted = STORE_PLAN_IDS.flatMap((plan) => {
    const product = choice.productFor(1, plan);
    return product === null ? [] : [{ plan, product }];
  });
  if (wanted.length === 0) return {};
  const prices = await store.prices(wanted.map((one) => one.product));
  const found: Partial<Record<StorePlanId, string>> = {};
  for (const { plan, product } of wanted) {
    const price = prices.get(priceKey(product));
    if (price !== undefined) found[plan] = price;
  }
  return found;
}
