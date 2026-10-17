import type { StorePurchase } from "@common/contracts/http/billing";
import type { StoreProduct } from "./config";

/** A purchase the store holds, with how to tell the store it was delivered. */
export type HeldPurchase = {
  proof: StorePurchase;
  /** Tells the store the purchase was delivered (acknowledges it on Google Play, finishes it on the App Store). */
  finish: () => Promise<void>;
};

/** What buying one product came to. */
export type StorePurchaseResult =
  | ({ kind: "purchased" } & HeldPurchase)
  | { kind: "cancelled" }
  // The store needs more before the purchase completes (Ask to Buy, a payment that is not through).
  | { kind: "pending" }
  // The account already holds this subscription: its purchase is the one to send.
  | { kind: "already_owned" }
  | { kind: "unavailable" }
  | { kind: "failed" };

/**
 * The native store as the app uses it (C129): one purchase, and the purchases it still holds. The real one
 * is `createExpoIapStore`; tests pass a fake.
 */
export interface StorePort {
  /** Starts the store's purchase for the product, tagged with the account id the server checks. */
  purchase(
    request: r<StoreProduct & { accountId: string }>,
  ): Promise<StorePurchaseResult>;
  /** The purchases of this build's products that the store still holds for the person. */
  held(productIds: ReadonlySet<string>): Promise<readonly HeldPurchase[]>;
  /** The store's own localised price for each product that has one, by `priceKey`; a store that cannot be reached gives none. */
  prices(
    products: readonly r<StoreProduct>[],
  ): Promise<ReadonlyMap<string, string>>;
}

/** The key of a product in `StorePort.prices`: its id, and its base plan when it has one. */
export function priceKey(product: r<StoreProduct>): string {
  return product.basePlan === null
    ? product.productId
    : `${product.productId}/${product.basePlan}`;
}
