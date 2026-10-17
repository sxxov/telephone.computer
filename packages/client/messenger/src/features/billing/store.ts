import type { StorePurchase } from "@common/contracts/http/billing";
import type { StoreProduct } from "./config";
import type { PlanChangeDirection } from "./direction";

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

/** Changing a Space's plan inside its slot: the current product and the sibling to move to, and which way it goes (BP-07). */
export type StoreChange = {
  from: StoreProduct;
  to: StoreProduct;
  direction: PlanChangeDirection;
  accountId: string;
};

/**
 * What a change came to. Besides a purchase's results: `scheduled` is a change the store accepted that starts at the
 * renewal, so no transaction comes yet; `not_held` is a store account that does not hold the Space's subscription.
 */
export type StoreChangeResult =
  StorePurchaseResult | { kind: "scheduled" } | { kind: "not_held" };

/**
 * The native store as the app uses it (C129): one purchase, a change of plan, and the purchases it still holds. The
 * real one is `createExpoIapStore`; tests pass a fake.
 */
export interface StorePort {
  /** Starts the store's purchase for the product, tagged with the account id the server checks. */
  purchase(
    request: r<StoreProduct & { accountId: string }>,
  ): Promise<StorePurchaseResult>;
  /**
   * Moves a Space's subscription to another plan of its slot (BP-07, C134). iOS buys the sibling product of the
   * slot's group; the store applies an upgrade at once and a downgrade at the renewal. Android requests the
   * sibling base plan against the subscription's current purchase token: an upgrade at once with proration, a
   * downgrade deferred to the renewal.
   */
  change(request: r<StoreChange>): Promise<StoreChangeResult>;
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
